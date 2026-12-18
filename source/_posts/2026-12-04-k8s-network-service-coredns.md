---
title: Kubernetes 上手笔记：Service、EndpointSlice 与 CoreDNS
date: 2026-12-04
categories:
  - k8s
tags:
  - Kubernetes
  - Service
  - EndpointSlice
  - CoreDNS
  - 网络
---

这篇文章只讲 Kubernetes 集群内网络中的一条核心链路：客户端如何解析 Service 名称，以及流量如何找到 Pod。

## 1. 为什么不能直接访问 Pod IP

Pod IP 会随着重建变化。Deployment 生成的多个副本需要一个稳定入口，因此集群使用 Service 聚合一组后端地址。

```mermaid
flowchart LR
    C[客户端 Pod] -->|DNS 查询 orders.prod| D[CoreDNS]
    D -->|ClusterIP| S[Service]
    S --> E[EndpointSlice]
    E --> P1[Pod 1]
    E --> P2[Pod 2]
```

## 2. Service 的基本配置

```yaml
apiVersion: v1
kind: Service
metadata:
  name: orders
  namespace: prod
spec:
  type: ClusterIP
  selector:
    app: orders
  ports:
    - name: http
      port: 80
      targetPort: 8080
```

这里的两个端口语义不同：

- `port` 是 Service 暴露的端口。
- `targetPort` 是容器实际监听的端口。

完整域名一般形如：

```text
orders.prod.svc.cluster.local
```

同命名空间可用 `orders`，跨命名空间可用 `orders.prod`。

## 3. selector 与 EndpointSlice

Service 后端由 `selector` 匹配 Pod 标签。匹配结果由 EndpointSlice 控制器维护。

```bash
kubectl get endpointslice -l kubernetes.io/service-name=orders -n prod
kubectl get pod -l app=orders -n prod -o wide
kubectl describe service orders -n prod
```

如果 EndpointSlice 空白，优先检查：

- Service selector 是否等于 Pod labels。
- Pod 是否 Ready。
- Pod 是否在目标命名空间。
- NetworkPolicy 是否阻止流量。

## 4. CoreDNS 排障

先确认集群 DNS 可用：

```bash
kubectl get pod -n kube-system -l k8s-app=kube-dns
kubectl logs -n kube-system -l k8s-app=kube-dns
```

用临时容器解析服务：

```bash
kubectl run dns-test --rm -it --image=busybox:1.36 --restart=Never -- \
  nslookup orders.prod.svc.cluster.local
```

若解析成功但请求失败，继续检查 Service 后端、Pod 监听端口、NetworkPolicy 和负载均衡规则。

## 5. 无头 Service

需要直接获得多个 Pod 地址时，可以使用无头 Service：

```yaml
apiVersion: v1
kind: Service
metadata:
  name: orders-headless
spec:
  clusterIP: None
  selector:
    app: orders
  ports:
    - port: 8080
      targetPort: 8080
```

无头 Service 不提供一个普通 ClusterIP。常用于 StatefulSet 和需要客户端自行发现实例的场景。

## 6. 排障命令

```bash
kubectl run curl-test --rm -it --image=curlimages/curl --restart=Never -- \
  curl -v http://orders.prod/healthz

kubectl get endpointslice -n prod
kubectl get service orders -n prod -o wide
kubectl describe pod -n prod -l app=orders
```

按顺序检查：DNS、Service、Endpoint、Pod、探针、目标端口和网络策略。

## 7. 参考文档

- Kubernetes 官方文档：Service — https://kubernetes.io/docs/concepts/services-networking/service/
- Kubernetes 官方文档：EndpointSlices — https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/
- Kubernetes 官方文档：DNS for Services and Pods — https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/
