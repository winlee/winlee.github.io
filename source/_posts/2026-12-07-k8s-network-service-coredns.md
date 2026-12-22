---
title: Kubernetes 上手笔记：Service、EndpointSlice 与 CoreDNS
date: 2026-12-07
categories:
  - k8s
tags:
  - Kubernetes
  - Service
  - EndpointSlice
  - CoreDNS
  - 网络
---

看到 Service YAML 里的 `selector`、`port` 和 `targetPort`，常见疑问是：`kubectl apply` 之后谁读取这些字段？Service 怎么知道 Pod 的 IP？Pod 里写 `http://orders` 时，CoreDNS 做了什么？本文从一个三副本 HTTP 服务开始，把控制面如何维护 Service 后端、DNS 如何解析名称、数据面如何把连接送到 Pod，按时间顺序走一遍。

## 1. 先纠正一张图：DNS 解析和流量转发不是一回事

Pod IP 会随着重建变化。Service 给一组后端 Pod 提供稳定入口，但要分清两个过程：

1. **服务发现（控制面 + DNS）**：CoreDNS 把服务名解析成 ClusterIP。DNS 只回答“这个名字对应哪个 IP”，不替客户端代理 HTTP 请求。
2. **数据转发（节点网络数据面）**：客户端连接 ClusterIP 后，节点上的 Service 转发实现再把流量送到某个后端 Pod。

```mermaid
flowchart TB
    subgraph CP[控制面：持续维护期望映射]
      SVC[Service 对象] -->|selector 匹配 Pod| ES[EndpointSlice：Pod IP 和端口]
      SVC -->|Service DNS 信息| DNSDB[CoreDNS Kubernetes 插件维护的 DNS 数据]
    end
    subgraph DP[数据面：一次实际请求]
      APP[客户端 Pod：请求 orders:80] -->|DNS 查询| DNS[CoreDNS]
      DNS -->|返回 ClusterIP，例如 10.96.x.y| APP
      APP -->|TCP 连接 ClusterIP:80| PROXY[节点 Service 转发实现]
      ES -.为转发实现提供后端地址.-> PROXY
      PROXY -->|选择一个就绪 Endpoint| POD[orders Pod IP:8080]
    end
```

图里的 EndpointSlice 是控制面保存的后端地址清单，不是网络数据包经过的一跳。一般集群由 kube-proxy 根据 Service 和 EndpointSlice 配置节点规则；也有集群使用 CNI/eBPF 等替代数据面，因此下面提到具体规则时以 kube-proxy 集群为例。

## 2. 准备一个可观察的例子

我们在 `prod` 命名空间运行三个 `orders` Pod。示例容器监听 TCP 9376；Service 给客户端提供 80 端口。先建命名空间：

```bash
kubectl create namespace prod
```

将以下内容保存为 `orders.yaml`。它包含 Deployment 和 Service 两个对象：

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: orders
  namespace: prod
spec:
  replicas: 3  # 希望控制器维持三个 Pod
  selector:
    matchLabels:
      app: orders  # Deployment 用它识别自己管理的 Pod
  template:
    metadata:
      labels:
        app: orders  # 这里也会被下面 Service 的 selector 使用
    spec:
      containers:
        - name: orders
          image: registry.k8s.io/serve_hostname
          ports:
            - name: http
              containerPort: 9376  # 容器内应用实际监听的端口
---
apiVersion: v1
kind: Service
metadata:
  name: orders
  namespace: prod
spec:
  type: ClusterIP  # 只在集群内提供稳定虚拟 IP；省略时默认也是 ClusterIP
  selector:
    app: orders  # 选择同命名空间中带有该标签的 Pod
  ports:
    - name: http
      protocol: TCP
      port: 80          # 客户端连接 Service 时使用的端口
      targetPort: http  # 转发到后端 Pod 的名为 http 的端口，即 9376
```

这里最重要的是标签必须连起来：Deployment 模板给 Pod 加 `app: orders`，Service 的 `selector` 也找 `app: orders`。Service 的 selector 不会去找 Deployment 对象，而是直接选择 Pod。

三个端口概念不要混：

| 字段 | 谁使用 | 本例值 | 含义 |
|---|---|---:|---|
| `containerPort` | Pod 模板文档化声明 | `9376` | 容器应用实际监听的端口；声明本身不负责打开端口或做转发 |
| Service `port` | Service 客户端 | `80` | 访问 `orders:80` 时连接的虚拟服务端口 |
| Service `targetPort` | Service 后端 | `http` → `9376` | 流量最终要到达的 Pod 端口；可写数字，也可引用容器端口名 |

## 3. `kubectl apply` 后发生了什么

执行：

```bash
kubectl apply -f orders.yaml
```

这条命令不是让 `kubectl` 登录每个节点修改 iptables，也不是直接让 Pod 去询问 CoreDNS。大致是下面的异步控制流程：

1. `kubectl` 读取 YAML，将对象创建/更新请求发送给 kube-apiserver。
2. API Server 做身份认证、权限检查、准入和字段校验；请求通过后，将 Deployment 和 Service 对象保存到集群的持久化存储中，并返回结果。此时“对象已创建”不等于所有 Pod 和网络规则都已经就绪。
3. API Server 为普通 `ClusterIP` Service 分配集群内部 IP，并在 Service 的 `spec.clusterIP` 等字段中反映出来。这个 IP 是集群虚拟服务地址，不是某台机器的网卡地址，也不是某个 Pod 的 IP。
4. Deployment 控制器发现期望副本是 3，就创建/维护 ReplicaSet 和三个 Pod；调度器把 Pod 放到节点，节点上的 kubelet 再启动容器。
5. EndpointSlice 控制器持续观察 Service 和 Pod，按 selector 计算后端，创建或更新 EndpointSlice。
6. 节点上的 kube-proxy（如果集群使用它）观察 Service 与 EndpointSlice 的变化，更新本机转发规则。CoreDNS 的 Kubernetes 插件也观察 Kubernetes API 中的 Service 等对象，维护可查询的 DNS 数据。

这些控制器各自观察 API 里的状态并逐步收敛，所以变化不是 `apply` 命令同步完成的。短暂时间内，Service 已经存在，但后端 EndpointSlice、节点转发或 DNS 缓存还在更新。

## 4. selector 如何变成 EndpointSlice

EndpointSlice 是 Service 后端端点的 API 表示。对本例来说，控制器会在 `prod` 命名空间里找标签匹配 `app=orders` 的 Pod，把它们的地址、端口和就绪状态放进一个或多个 EndpointSlice。通常每个 Endpoint 包含 Pod IP，端口是 Service 的 `targetPort` 解析结果，也就是 9376。

查看 Service 和后端清单：

```bash
kubectl get service orders -n prod -o wide
kubectl get pods -n prod -l app=orders -o wide
kubectl get endpointslice -n prod \
  -l kubernetes.io/service-name=orders -o wide
```

预期能看到一个 ClusterIP，以及三个 Pod IP 被列为后端。EndpointSlice 上的 endpoint conditions 会标明后端是否 Ready 等状态；对常规流量，未就绪的 Pod 一般不会作为可用后端转发。Service 创建成功但没有匹配到 Pod 时，Service 仍然可以有 ClusterIP，DNS 也可能正常解析，只是没有可用后端。

若 EndpointSlice 没有地址，按这个顺序核对：Service 和 Pod 是否同一 namespace；selector 和 Pod labels 是否完全一致；Pod 是否创建并通过 readiness probe；Service 的 `targetPort` 是否能解析到 Pod 端口。注意 `containerPort` 只是声明端口元数据，应用本身仍要真的监听对应端口。

## 5. CoreDNS 怎样把 `orders` 变成 IP

### 5.1 Pod 的 DNS 设置

集群通常通过名为 `kube-dns` 的 Service 给 Pod 提供 DNS 入口；即使实际 DNS 程序是 CoreDNS，这个 Service 名称和标签也可能仍叫 `kube-dns`，属于兼容约定。kubelet 为 Pod 写入 DNS 配置，常见 `/etc/resolv.conf` 大致如下（地址和集群域以实际集群为准）：

```text
nameserver 10.96.0.10
search prod.svc.cluster.local svc.cluster.local cluster.local
options ndots:5
```

- `nameserver` 是 Pod 发 DNS 查询时使用的 DNS 服务地址，通常是集群 DNS Service 的 ClusterIP。
- `search` 是短名字的补全后缀。位于 `prod` 的 Pod 查询 `orders` 时，解析器会尝试把 namespace 和 Service 域补上。
- `cluster.local` 是常见默认集群域，但可以被集群管理员改掉；不能在所有集群里都硬编码它。

因此服务名常见写法是：

| 客户端 Pod 所在位置 | 可用名称 | 说明 |
|---|---|---|
| `prod` 命名空间 | `orders` | 短名字，依赖 Pod 的 search 域 |
| 其他命名空间 | `orders.prod` | 指定 Service 所在 namespace |
| 任意命名空间 | `orders.prod.svc.cluster.local` | 完整 Service DNS 名；集群域可能不是 `cluster.local` |

### 5.2 CoreDNS 回答的是什么

CoreDNS 通常通过 `kubernetes` 插件读取/观察 Kubernetes API 中的 Service 数据。收到 `orders.prod.svc.cluster.local` 的 DNS 查询后，对普通有 ClusterIP 的 Service，CoreDNS 返回对应的 ClusterIP 的 A 记录（IPv4）或 AAAA 记录（IPv6）。它不是每次都把 DNS 查询转成一次 HTTP 请求，也不是把请求代理到 EndpointSlice 里的 Pod。

可以把 CoreDNS 的工作概括成：

```text
orders.prod.svc.cluster.local  --DNS 查询-->  Service ClusterIP
```

它并不回答“这次 HTTP 应该由哪个 Pod 处理”。后端 Pod 的选取发生在客户端拿到 ClusterIP 并发起网络连接之后。

## 6. DNS 成功后，Service 流量怎么到 Pod

假设客户端执行 `wget -qO- http://orders:80`：

1. 客户端的 DNS resolver 根据 `/etc/resolv.conf`，将 `orders` 补全为类似 `orders.prod.svc.cluster.local`，向集群 DNS 地址发送查询。
2. CoreDNS 返回 Service ClusterIP，例如某个 `10.x.x.x` 地址。DNS 到此完成；不会返回某个普通 Service 的单一 Pod IP。
3. 客户端建立到 `ClusterIP:80` 的 TCP 连接。
4. 如果集群使用 kube-proxy，节点上由它配置的转发规则识别目标 ClusterIP 和 Service 端口，从可用后端中选一个，做相应转发/地址转换，将流量送到 `PodIP:9376`。其他集群可能由 eBPF 等数据面实现相同的 Service 抽象。
5. Pod 内应用在 9376 端口收到连接并返回响应。

```mermaid
sequenceDiagram
    participant App as 客户端 Pod
    participant DNS as CoreDNS
    participant Proxy as 节点 Service 数据面
    participant Pod as orders Pod
    App->>DNS: 查询 orders.prod.svc.cluster.local
    DNS-->>App: 返回 ClusterIP
    App->>Proxy: TCP 连接 ClusterIP:80
    Proxy->>Pod: 转发到 PodIP:9376
    Pod-->>App: HTTP 响应（经数据面返回）
```

所以：**DNS 把名字变成 Service IP；Service 数据面把 Service IP:port 转成某个后端 Pod IP:targetPort。** 如果 DNS 解析正常但请求失败，不能据此认定 Service 已经能转发。

## 7. 动手验证整条链路

先创建对象，再确认控制器已把后端收敛出来：

```bash
kubectl apply -f orders.yaml
kubectl get deployment,pods,service -n prod -o wide
kubectl get endpointslice -n prod \
  -l kubernetes.io/service-name=orders -o yaml
```

从同一个命名空间启动一个临时调试 Pod：

```bash
kubectl run dns-test -n prod \
  --image=busybox:1.36 --restart=Never --command -- sleep 3600
```

看 Pod 收到的 DNS 配置、解析结果，再实际发请求：

```bash
kubectl exec -n prod dns-test -- cat /etc/resolv.conf
kubectl exec -n prod dns-test -- nslookup orders
kubectl exec -n prod dns-test -- nslookup orders.prod.svc.cluster.local
kubectl exec -n prod dns-test -- wget -qO- http://orders:80
```

`nslookup` 的答案应是 Service 的 ClusterIP；`wget` 的响应是后端程序返回的内容。多副本下，重复请求可能由不同 Pod 响应，但不要把它理解成 DNS 在每次请求时轮询 Pod——普通 Service 的 DNS 答案仍是同一个 ClusterIP，后端选择在数据面完成，也不承诺严格轮询顺序。

清理调试 Pod（Deployment 和 Service 按需保留）：

```bash
kubectl delete pod dns-test -n prod
```

## 8. 无头 Service：DNS 直接返回后端地址

普通 Service 有 ClusterIP，DNS 返回 ClusterIP。无头 Service 是一个重要例外：设置 `clusterIP: None` 后，不分配普通虚拟 IP，也不由 kube-proxy 为它提供 ClusterIP 转发；有 selector 时，DNS 返回匹配到的后端 Pod 地址集合。

```yaml
apiVersion: v1
kind: Service
metadata:
  name: orders-headless
  namespace: prod
spec:
  clusterIP: None  # 明确创建无头 Service，不是省略 clusterIP
  selector:
    app: orders
  ports:
    - name: http
      port: 9376
      targetPort: http
```

客户端需要消费多个 DNS 答案并自行选择实例。无头 Service 常用于 StatefulSet 等需要发现各个实例的场景；它和普通 ClusterIP Service 的解析结果、负载均衡责任都不同。

## 9. 排障：沿链路一段一段验证

| 表现 | 先查什么 | 常见原因 |
|---|---|---|
| `orders` 无法解析 | Pod 的 `/etc/resolv.conf`、DNS Pod / `kube-dns` Service、CoreDNS 日志 | Pod DNS policy 错误、CoreDNS 不健康、名字或 namespace 不对 |
| 能解析到 ClusterIP，但连接超时/失败 | Service ports、EndpointSlice、Pod 监听、网络策略、节点 Service 数据面 | selector 没有后端、`targetPort` 错、应用没监听、NetworkPolicy 拦截 |
| EndpointSlice 没有地址 | Service selector、Pod labels、namespace、Pod Ready 状态 | 标签不匹配或后端未就绪 |
| 集群内用 IP 能通，域名不通 | CoreDNS Service 和 Pod DNS 配置 | DNS 组件链路异常 |
| 同 namespace 可以，跨 namespace 不行 | 客户端使用的名字 | 跨 namespace 应写 `orders.prod` 或完整域名 |

常用检查命令：

```bash
kubectl get svc orders -n prod -o yaml
kubectl describe svc orders -n prod
kubectl get pods -n prod -l app=orders -o wide
kubectl get endpointslice -n prod -l kubernetes.io/service-name=orders -o yaml
kubectl get pods,svc -n kube-system -l k8s-app=kube-dns -o wide
kubectl logs -n kube-system -l k8s-app=kube-dns
```

建议按“DNS 名称能否解析 → Service 是否存在 → EndpointSlice 是否有可用地址 → Pod 端口能否直连 → Service 数据面是否转发”的顺序定位，不要把 CoreDNS、EndpointSlice、kube-proxy 当成同一个组件。

## 10. 参考文档

- Kubernetes 官方文档：Service — https://kubernetes.io/docs/concepts/services-networking/service/
- Kubernetes 官方文档：EndpointSlices — https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/
- Kubernetes 官方文档：DNS for Services and Pods — https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/
- Kubernetes 官方文档：Debug Services — https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/
- CoreDNS 官方文档：Kubernetes 插件 — https://coredns.io/plugins/kubernetes/
