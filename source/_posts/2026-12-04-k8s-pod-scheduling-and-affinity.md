---
title: Kubernetes 上手笔记：Pod 调度与亲和性
date: 2026-12-04
categories:
  - k8s
tags:
  - Kubernetes
  - Pod
  - 调度
  - affinity
  - 污点容忍度
---

看到 `nodeAffinity`、`tolerations`、`topologySpreadConstraints` 这类 YAML 时，光记住字段名很难知道 Pod 最后会去哪。本文换一种方式：先看调度器如何做决定，再用一个三副本订单服务，从节点标签、资源请求一路配置到跨可用区分布。每段配置都说明“谁在选谁、字段是什么意思、写错会发生什么”。

## 1. 先建立一个调度画面

假设集群有几台 worker 节点，分布在不同可用区。我们提交一个 Deployment，Deployment 创建 Pod；调度器为每个尚未分配节点的 Pod 找一台合适的机器。它不负责拉镜像或启动容器，这些工作由目标节点上的 kubelet 完成。

```mermaid
flowchart LR
    U[提交 Deployment] --> D[Deployment 创建 Pod]
    D --> S[kube-scheduler]
    S --> F[过滤：资源和硬规则是否满足]
    F -->|留下候选节点| R[打分：哪个节点更合适]
    R --> B[绑定 Pod 到节点]
    B --> K[kubelet 拉镜像并启动容器]
```

可以把调度记成两步：

1. **过滤**：节点资源不足、标签不匹配、污点未容忍等，都会让节点出局。
2. **打分**：对剩余节点按偏好打分，选一个更合适的。软规则只影响“更想去哪”，不是承诺。

如果没有额外规则，调度器会根据资源和内置策略做安排。只有当业务确实有“必须去哪”或“最好分散”的要求时，才需要加约束。

## 2. 第一件事：看懂资源请求

调度器会先看 Pod 的 `requests`，判断节点是否还有足够的可分配资源。这里的判断不是看 `kubectl top` 此刻的瞬时使用量，而是根据节点可分配资源和已调度 Pod 的 requests 做账。

```yaml
resources:
  requests:
    cpu: 250m       # 请求 0.25 个 CPU 核，m 是 millicpu
    memory: 256Mi   # 请求 256 MiB 内存
  limits:
    cpu: "1"        # CPU 使用上限为 1 核；超出时通常会被节流
    memory: 512Mi   # 内存上限；超过后容器可能被 OOMKilled
```

- `requests` 主要回答“调度时至少要给我预留多少资源”。requests 过大，即使实际使用很少，也可能让 Pod 无法装进任何节点。
- `limits` 主要回答“运行时最多能用多少”。CPU 达到 limit 通常表现为节流；内存超过 limit 则可能被内核终止。
- `250m` 等于四分之一个 CPU 核；`1` 个 CPU 等于 `1000m`。`Mi` 是二进制单位，和 `M` 不一样。

所以，节点上看起来“还有空闲内存”，不一定意味着 Pod 能调度进去：还要看 requests 账面是否装得下，以及其他硬约束是否通过。

## 3. 最简单的规则：nodeSelector

Kubernetes 节点本身带有标签。比如，管理员给有 SSD 的节点加上 `disk=ssd`：

```bash
kubectl label node worker-a disk=ssd
kubectl get nodes -L disk
```

Pod 中这样写：

```yaml
spec:
  nodeSelector:
    disk: ssd  # 只接受同时带有 disk=ssd 标签的节点
```

`nodeSelector` 是硬条件：没有匹配节点，Pod 就会留在 `Pending`。它适合简单的“必须选有某种标签的机器”，但只能做精确的键值匹配，没有“优先但不强制”等表达。

## 4. 节点亲和性：必须满足还是尽量满足

`nodeAffinity` 根据**节点标签**选择节点，是 `nodeSelector` 的增强版。字段名很长，先拆成两部分看：

- `requiredDuringSchedulingIgnoredDuringExecution`：调度时必须满足；不满足就不安排。这里的 `IgnoredDuringExecution` 表示 Pod 已经运行后，节点标签后来改变，不会因此自动把 Pod 踢走或重调度。
- `preferredDuringSchedulingIgnoredDuringExecution`：调度器尽量满足；找不到匹配节点仍可安排到别处。

下面表示“必须在 Linux 节点上运行；如果有 SSD 节点，优先选 SSD”：

```yaml
affinity:
  nodeAffinity:
    # 硬条件：不满足时，这台节点直接被过滤掉
    requiredDuringSchedulingIgnoredDuringExecution:
      nodeSelectorTerms:
        - matchExpressions:
            - key: kubernetes.io/os
              operator: In
              values:
                - linux
    # 软条件：匹配到 disk=ssd 的节点会得到偏好分，但不是保证
    preferredDuringSchedulingIgnoredDuringExecution:
      - weight: 80  # 1 到 100；数值越大，这条偏好影响越大
        preference:
          matchExpressions:
            - key: disk
              operator: In
              values:
                - ssd
```

读表达式时可以这样理解：`key` 是检查哪个标签，`operator: In` 是标签值要落在 `values` 列表中。一个 `matchExpressions` 里的多条表达式要**同时**满足；多个 `nodeSelectorTerms` 之间是“满足其中一组即可”。如果同时写了 `nodeSelector` 和 `nodeAffinity`，两者都必须满足。

常见 operator：

| operator | 含义 | 例子 |
|---|---|---|
| `In` | 标签存在且值在列表中 | `disk` 是 `ssd` 或 `nvme` |
| `NotIn` | 标签值不在列表中 | 排除 `pool=spot` |
| `Exists` | 只要求标签键存在 | 节点有 `gpu` 这个标签即可 |
| `DoesNotExist` | 要求标签键不存在 | 节点不能带 `maintenance` 标签 |

`weight` 不是百分比，也不是“80% 的 Pod 去 SSD”。它是偏好打分的一部分，最终选址还会结合调度器的其他分数。

## 5. Pod 亲和与反亲和：根据其他 Pod 的位置做决定

上面的节点亲和性看的是“节点有什么标签”。Pod 亲和性看的是“其他 Pod 在哪里”：

- `podAffinity`：倾向或要求和匹配的 Pod 靠近，例如让 Web Pod 与 Redis Pod 尽量处在同一可用区，减少跨区通信。
- `podAntiAffinity`：倾向或要求和匹配的 Pod 分开，例如避免同一服务的副本落到同一台机器。

片段示例：让 `app=frontend` 的 Pod 尽量和 `app=redis` 在同一个可用区。这里的“同一个”由 `topologyKey` 指定：节点上该标签值相同，就视为同一个拓扑域。

```yaml
affinity:
  podAffinity:
    # preferred 是软规则：没有 Redis 的可用区仍可作为兜底
    preferredDuringSchedulingIgnoredDuringExecution:
      - weight: 70
        podAffinityTerm:
          labelSelector:
            matchLabels:
              app: redis  # 找已有的、标签为 app=redis 的 Pod
          topologyKey: topology.kubernetes.io/zone  # 按可用区判断“靠近”
```

若把它改成 `requiredDuringSchedulingIgnoredDuringExecution`，就变成硬规则：没有任何可用区已有匹配的 Redis Pod，frontend 就可能一直 `Pending`。不要只看到 `podAffinity` 就理解成“在同一台机器”——到底按节点还是按可用区，取决于 `topologyKey`，比如 `kubernetes.io/hostname` 才是按主机名分组。

Pod 反亲和性用类似结构，字段名是 `podAntiAffinity`。它能让副本彼此远离；如果使用硬反亲和要求每台机器最多一个副本，那么三副本至少需要三台符合条件的节点，否则剩余副本无法调度。集群很大时，Pod 间亲和计算成本也更高；简单的副本均匀分布通常优先考虑第 7 节的拓扑打散。

## 6. 污点与容忍度：节点说“不欢迎”，Pod 申请通行

污点加在**节点**上，用来排斥没有对应容忍度的 Pod；容忍度写在**Pod** 上，表示它可以接受这个污点。可以把它记作门禁：节点挂门禁，Pod 带通行条件。

例如，把 `worker-a` 作为订单服务专用节点：

```bash
kubectl label node worker-a dedicated=orders
kubectl taint node worker-a dedicated=orders:NoSchedule
```

- `dedicated=orders` 是标签，可供 `nodeSelector` / 节点亲和性选中。
- `dedicated=orders:NoSchedule` 是污点。没有匹配容忍度的新 Pod 不会被调度到这台节点。

Pod 的容忍度这样写：

```yaml
tolerations:
  - key: dedicated       # 要匹配的污点键
    operator: Equal      # 要求键和值都相同
    value: orders        # 对应 dedicated=orders
    effect: NoSchedule   # 对应污点的效果
```

容易误解的一点：**容忍不等于选择**。它只让 Pod 有资格去这台节点，并不保证会去；Pod 仍可能被安排到其他普通节点。如果目标是“只用专用节点”，还要加节点标签选择，例如：

```yaml
nodeSelector:
  dedicated: orders  # 选择专用节点
```

`NoSchedule` 影响新调度，不会驱逐已经在节点上运行的 Pod。`NoExecute` 除了影响新 Pod，还会驱逐不容忍该污点的已有 Pod。初学时先掌握这两种差别即可。

## 7. 拓扑打散：让副本分布在不同可用区

假设订单服务有三个副本，集群横跨 `zone-a` 和 `zone-b`。`topologySpreadConstraints` 可限制同一工作负载在拓扑域之间的不均衡程度：

```yaml
topologySpreadConstraints:
  - maxSkew: 1  # 允许的最大副本数差距为 1
    topologyKey: topology.kubernetes.io/zone  # 按节点上的 zone 标签分组
    whenUnsatisfiable: DoNotSchedule  # 无法满足时宁可 Pending，也不违反规则
    labelSelector:
      matchLabels:
        app: orders  # 统计哪些已有 Pod；必须和下面 template 的标签对上
```

逐字段读：

- `topologyKey` 取自**节点标签**；同一个标签值是一组，例如同一可用区。
- `labelSelector` 选出要一起统计的**已有 Pod**。Deployment 模板必须给 Pod 打上 `app: orders`，否则打散统计对象就不是你以为的那些副本。
- `maxSkew: 1` 约束各可用区之间的数量差，目标是尽量均衡；不是承诺每个区恰好一个 Pod。
- `DoNotSchedule` 是硬约束，可能使扩容 Pod 停留在 `Pending`。换成 `ScheduleAnyway` 后，调度器会优先选择能改善均衡的节点，但必要时仍会安排到其他位置。

所有约束会一起生效。比如节点亲和性只允许某个区、另一个区又没有符合条件的节点，再叠加 `DoNotSchedule`，就可能没有任何合法位置。拓扑键也必须在相关节点上正确设置；缺少 `topology.kubernetes.io/zone` 标签的节点不会成为这个约束的有效拓扑域。

## 8. 跟着做：给三副本订单服务配置调度

现在把前面的概念合起来。目标是：

1. 订单服务运行三个副本，每个副本请求 `200m` CPU 和 `256Mi` 内存。
2. 优先选 SSD 节点，但没有 SSD 时允许回退。
3. 三个副本尽量均匀地分布在可用区；若严格均衡做不到，就不强行破坏规则。

### 8.1 先检查节点条件

```bash
kubectl get nodes -L topology.kubernetes.io/zone,disk
```

确认 worker 节点具有可用区标签，并为 SSD 节点添加 `disk=ssd`。以下命令里的节点名需要换成你集群中的真实节点：

```bash
kubectl label node worker-a disk=ssd
kubectl label node worker-b disk=ssd
kubectl create namespace prod
```

假设 `worker-a`、`worker-b` 分布在两个可用区，且两个区都有可用于该 Pod 的节点。若集群只有一个可用区，或者某个拓扑域没有符合其他条件的节点，后面的硬打散约束可能让 Pod 无法调度。

### 8.2 阅读完整 Deployment

将下面内容保存为 `orders-scheduling.yaml`，把镜像换成你自己的有效镜像：

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: orders
  namespace: prod
spec:
  replicas: 3  # Deployment 期望维持三个 Pod 副本
  selector:
    matchLabels:
      app: orders  # 必须和 template.metadata.labels 匹配
  template:
    metadata:
      labels:
        app: orders  # 供 Deployment 识别，也供拓扑打散统计
    spec:
      affinity:
        nodeAffinity:
          # 硬条件：只考虑 Linux 节点；不满足就不能运行
          requiredDuringSchedulingIgnoredDuringExecution:
            nodeSelectorTerms:
              - matchExpressions:
                  - key: kubernetes.io/os
                    operator: In
                    values:
                      - linux
          # 软条件：优先 SSD，但没有 SSD 节点时仍可回退
          preferredDuringSchedulingIgnoredDuringExecution:
            - weight: 80
              preference:
                matchExpressions:
                  - key: disk
                    operator: In
                    values:
                      - ssd
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: DoNotSchedule
          labelSelector:
            matchLabels:
              app: orders  # 对应 template.labels；否则无法正确统计本服务副本
      containers:
        - name: orders
          image: registry.example.com/orders:v1.0.0  # 替换成你的镜像
          resources:
            requests:
              cpu: 200m
              memory: 256Mi
            limits:
              cpu: "1"
              memory: 512Mi
```

观察调度结果：

```bash
kubectl apply -f orders-scheduling.yaml
kubectl get pods -n prod -l app=orders -o wide
```

`-o wide` 会显示每个 Pod 所在的 NODE。三个副本应分布在符合规则的节点上，并在可用区之间尽量保持数量差不超过 1。由于 SSD 是偏好而不是硬条件，某个副本未必一定选中 SSD；节点资源、当前 Pod 分布和其他调度规则也会影响最终选择。

### 8.3 可选：把订单服务限定到专用节点池

若不只是“优先 SSD”，而是要严格使用专用节点，先给那组节点同时加标签和污点：

```bash
kubectl label node worker-a dedicated=orders
kubectl taint node worker-a dedicated=orders:NoSchedule
```

然后在上面 Deployment 的 `spec.template.spec` 中同时加入下面两个字段：

```yaml
nodeSelector:
  dedicated: orders  # 选择专用节点：不能只写 toleration
tolerations:
  - key: dedicated
    operator: Equal
    value: orders
    effect: NoSchedule  # 允许通过该节点的门禁
```

这时必须确认所有目标专用节点都具有正确标签、污点，并且可用区标签齐全。只加 `tolerations` 会“允许进入”，但不会“只去那里”；只加 `nodeSelector` 而没容忍对应污点，也进不去。

## 9. Pod 为什么一直 Pending：按事件查

调度失败先看事件，不要先看容器日志——Pod 尚未被安排到节点时，容器可能根本还没启动：

```bash
kubectl describe pod -n prod <pod-name>
kubectl get events -n prod --sort-by=.lastTimestamp
kubectl describe node <node-name>
```

`describe pod` 底部的 Events 常会出现 `FailedScheduling`，并给出类似“资源不足”“不符合 node affinity”“有未容忍污点”“拓扑约束不满足”的原因。再按原因检查：

| 事件线索 | 检查方向 |
|---|---|
| `Insufficient cpu` / `Insufficient memory` | 降低 requests、扩容节点或检查其他 Pod 的 requests |
| `didn't match Pod's node affinity/selector` | 对照 Pod 条件检查节点标签拼写和值 |
| `untolerated taint` | 确认是否应该容忍该污点；不要为了消除报错而盲目容忍所有污点 |
| `topology spread constraint` | 检查可用区标签、selector、可用域数量和其他硬约束是否冲突 |
| PVC / volume 相关提示 | 检查 PVC、StorageClass 和卷拓扑；存储本身也会影响调度 |

最有效的排查顺序是：先读 `FailedScheduling` 原文，再逐项核对资源、节点标签、污点/容忍度、Pod 拓扑规则和存储。别同时随意改很多 YAML，否则很难知道是哪条规则起作用。

## 10. 参考文档

- Kubernetes 官方文档：Assigning Pods to Nodes（nodeSelector、节点亲和性、Pod 亲和性与反亲和性）— https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/
- Kubernetes 官方文档：Taints and Tolerations — https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/
- Kubernetes 官方文档：Pod Topology Spread Constraints — https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints/
- Kubernetes 官方文档：Managing Resources for Containers — https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/
