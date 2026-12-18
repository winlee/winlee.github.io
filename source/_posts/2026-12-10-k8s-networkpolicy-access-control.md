---
title: Kubernetes 上手笔记：NetworkPolicy 隔离 Pod 网络
date: 2026-12-10
categories:
  - k8s
tags:
  - Kubernetes
  - NetworkPolicy
  - CNI
  - 网络安全
---

这篇文章只讲 Kubernetes 网络隔离：NetworkPolicy 如何限制哪些 Pod、命名空间和端口可以互相访问。

## 1. 默认状态

NetworkPolicy 不隔离流量；只有策略选择到目标 Pod 后，策略才开始限制流量。集群还必须使用支持 NetworkPolicy 的 CNI，策略才会真正生效。

```mermaid
flowchart LR
    F[frontend Pod] -->|允许 TCP 8080| O[orders Pod]
    U[未知 Pod] --x|策略拒绝| O
```

NetworkPolicy 是工作负载级网络规则，不是网络防火墙替代品，也不能替代应用鉴权。

## 2. 只允许前端访问订单服务

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: orders-ingress
  namespace: prod
spec:
  podSelector:
    matchLabels:
      app: orders
  policyTypes:
    - Ingress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app: frontend
      ports:
        - protocol: TCP
          port: 8080
```

该策略只选择带 `app: orders` 标签的目标 Pod，并允许来自同命名空间中 `app: frontend` Pod 的 TCP 8080 流量。

## 3. namespaceSelector

允许另一个命名空间访问：

```yaml
ingress:
  - from:
      - namespaceSelector:
          matchLabels:
            environment: prod
    ports:
      - protocol: TCP
        port: 8080
```

命名空间标签使用：

```bash
kubectl label namespace prod environment=prod
```

## 4. 同时限制命名空间和 Pod

一个 `from` 条目中的多个选择器会按逻辑与关系组合：

```yaml
from:
  - namespaceSelector:
      matchLabels:
        team: platform
    podSelector:
      matchLabels:
        app: gateway
```

多个 `- from` 条目是逻辑或关系，任意一个匹配即可。

## 5. 禁止所有出站流量

先选中 Pod，再只允许 DNS 和特定依赖：

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: orders-egress
  namespace: prod
spec:
  podSelector:
    matchLabels:
      app: orders
  policyTypes:
    - Egress
  egress:
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system
      ports:
        - protocol: UDP
          port: 53
        - protocol: TCP
          port: 53
```

示例只是核心骨架，生产中还应补充数据库、Redis、消息队列和外部 API 的端点规则。

## 6. 排障

```bash
kubectl get networkpolicy -n prod
kubectl describe networkpolicy orders-ingress -n prod
kubectl exec -n prod <frontend-pod> -- curl -v http://orders:8080/healthz
```

若流量突然失败，先确认是否是最近创建或修改了策略，再检查：

- Pod 标签是否与 `podSelector` 一致。
- 命名空间标签是否已设置。
- 入站和出站是否同时被策略限制。
- 源地址是否来自网关而不是业务 Pod。
- CNI 是否支持并已加载策略。

## 7. 参考文档

- Kubernetes 官方文档：Network Policies — https://kubernetes.io/docs/concepts/services-networking/network-policies/
