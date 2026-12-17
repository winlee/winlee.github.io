---
title: Kubernetes 上手笔记：HPA 自动扩缩容
date: 2026-12-17
categories:
  - k8s
tags:
  - Kubernetes
  - HPA
  - metrics-server
  - 自动扩缩容
---

这篇文章只讲 HPA：根据指标调整 Deployment 副本数，以及如何避免自动扩缩容配置失效或震荡。

## 1. HPA 做什么

HPA 根据指标周期性计算期望副本数，不负责启动节点。需要 Cluster Autoscaler 时，它负责在 Pod 因资源不足无法调度时扩节点。

```mermaid
flowchart LR
    M[指标来源] --> H[HPA 控制器]
    H --> D[Deployment]
    D --> P[增加或减少 Pod]
    P --> N[节点资源不足时触发节点扩容]
```

常见指标来源包括 metrics-server 的 CPU 和内存、自定义指标与外部指标。

## 2. 基于 CPU 的 HPA

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: orders
  namespace: prod
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: orders
  minReplicas: 3
  maxReplicas: 10
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70
```

CPU Utilization 以 Pod 的 CPU `requests` 为基准。若未设置 requests，利用率计算可能无法按预期工作。

## 3. 检查指标和状态

```bash
kubectl get hpa orders -n prod
kubectl describe hpa orders -n prod
kubectl top pod -n prod
kubectl get deployment orders -n prod
```

常见状态包括：

- `FailedGetResourceMetric`：metrics-server 或指标不可用。
- `Unknown`：最近指标不足，HPA 会保守处理。
- 副本数频繁变化：指标抖动、阈值过低或冷却窗口不合适。

## 4. 配置 Pod requests

```yaml
resources:
  requests:
    cpu: 250m
    memory: 256Mi
  limits:
    cpu: "1"
    memory: 512Mi
```

未设置合理 requests 时，CPU 统计不等于业务容量，内存指标也不一定适合直接用于扩缩容。高流量场景可以同时使用自定义指标，如队列长度和请求并发数。

## 5. 缩容保护与行为策略

```yaml
behavior:
  scaleUp:
    stabilizationWindowSeconds: 0
  scaleDown:
    stabilizationWindowSeconds: 300
```

增容应快，缩容应慢；否则流量刚增加就扩容，流量稍降就缩容，会形成震荡。

具体窗口要根据启动时间、流量周期和业务损失评估，不要一律复制默认值。

## 6. HPA 不解决的瓶颈

副本增加但数据库连接池已满、下游依赖限流、缓存击穿或节点容量不足时，只扩副本不会改善性能。

上线前确认：

- metrics-server 正常。
- Pod 已设置 requests。
- 最小副本数覆盖节点故障。
- 最大副本数不超过数据库和下游容量。
- 缩容不会丢失正在处理的请求。

## 7. 参考文档

- Kubernetes 官方文档：Horizontal Pod Autoscaling — https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/
- Kubernetes 官方文档：Resource Metrics Pipeline — https://kubernetes.io/docs/tasks/debug/debug-cluster/resource-metrics-pipeline/
