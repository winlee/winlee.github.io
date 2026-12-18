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

这篇文章只讲一个问题：为什么 Pod 会落在某台节点，以及如何让调度结果符合资源、可用区和业务隔离要求。

## 1. 调度发生在谁身上

调度器只负责把尚未绑定的 Pod 绑定到节点，不负责启动容器。节点上的 kubelet 收到绑定结果后，再拉取镜像并管理容器生命周期。

```mermaid
flowchart LR
    API[kube-apiserver] --> S[kube-scheduler]
    S -->|过滤不合适节点| F[候选节点]
    F -->|打分并选址| B[绑定到目标节点]
    B --> K[kubelet]
    K --> C[启动容器]
```

调度器先过滤不满足条件的节点，再为候选节点打分。常见约束包括：CPU 和内存是否充足、节点亲和性、污点与容忍度、拓扑打散、PVC 是否能挂载等。

## 2. requests 和 limits

```yaml
resources:
  requests:
    cpu: 250m
    memory: 256Mi
  limits:
    cpu: "1"
    memory: 512Mi
```

`requests` 是调度器判断资源是否足够的依据；`limits` 是运行时约束。CPU 超限会被节流，内存超限可能触发 OOMKilled。

检查资源与调度状态：

```bash
kubectl get pod -o wide
kubectl describe pod <pod-name>
kubectl top pod
kubectl top node
```

如果 Pod 长时间是 `Pending`，优先看 Events 中的 `FailedScheduling`，不要只看容器日志。

## 3. nodeSelector

最简单的节点约束是标签选择：

```yaml
spec:
  nodeSelector:
    disktype: ssd
```

节点先打标签：

```bash
kubectl label node worker-1 disktype=ssd
```

标签不匹配时，Pod 不会进入运行状态，而会停在 `Pending`。

## 4. 节点亲和性

需要软约束或更复杂表达时使用节点亲和性：

```yaml
spec:
  affinity:
    nodeAffinity:
      preferredDuringSchedulingIgnoredDuringExecution:
        - weight: 80
          preference:
            matchExpressions:
              - key: topology.kubernetes.io/zone
                operator: In
                values:
                  - zone-a
```

`required...` 是调度必须满足的硬约束；`preferred...` 是尽量满足的软约束。已运行的 Pod 不会因为节点亲和性后来发生变化而立即重调度。

## 5. 污点与容忍度

污点加在节点上，容忍度声明在 Pod 上：

```bash
kubectl taint nodes worker-1 dedicated=orders:NoSchedule
```

```yaml
spec:
  tolerations:
    - key: dedicated
      operator: Equal
      value: orders
      effect: NoSchedule
```

容忍度表示允许调度，不表示必须调度。专用节点通常还要配合 `nodeSelector` 或节点亲和性使用。

## 6. Pod 分布与拓扑打散

三副本副本不要全部落在同一个可用区：

```yaml
spec:
  topologySpreadConstraints:
    - maxSkew: 1
      topologyKey: topology.kubernetes.io/zone
      whenUnsatisfiable: DoNotSchedule
      labelSelector:
        matchLabels:
          app: orders
```

`DoNotSchedule` 是硬约束，某些情况下会阻止扩容；`ScheduleAnyway` 则尽量满足约束，但允许兜底调度。

## 7. 调度排障清单

| 现象 | 优先检查 |
|---|---|
| Pod 一直 Pending | Events、节点资源、亲和性、污点、PVC |
| 明明资源充足却 Pending | nodeSelector、污点、拓扑约束、准入策略 |
| 副本集中在一台节点 | 镜像本地性、拓扑打散、节点评分、污点 |
| 挂载导致调度失败 | PVC 状态、StorageClass、卷的访问模式 |

## 8. 参考文档

- Kubernetes 官方文档：Assigning Pods to Nodes — https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/
- Kubernetes 官方文档：Taints and Tolerations — https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/
- Kubernetes 官方文档：Pod Topology Spread Constraints — https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints/
