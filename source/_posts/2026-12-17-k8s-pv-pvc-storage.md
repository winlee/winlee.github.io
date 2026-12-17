---
title: Kubernetes 上手笔记：PV、PVC 与有状态存储
date: 2026-12-17
categories:
  - k8s
tags:
  - Kubernetes
  - PVC
  - PV
  - StorageClass
  - 存储
---

这篇文章只讲 Kubernetes 存储：PV、PVC、StorageClass 如何把底层卷交给 Pod 使用，以及有状态工作负载需要注意什么。

## 1. 容器为什么需要持久卷

容器重建会丢失容器文件系统中的数据。Deployment 和 StatefulSet 的容器重建不是持久存储方案，数据库、消息队列和上传文件必须使用 Volume。

```mermaid
flowchart LR
    P[Pod] --> PVC[PVC 存储申请]
    PVC --> SC[StorageClass]
    SC --> PV[PV 实际存储卷]
    PV --> D[云盘或共享存储]
```

## 2. 创建 PVC

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: orders-data
  namespace: prod
spec:
  accessModes:
    - ReadWriteOnce
  storageClassName: fast
  resources:
    requests:
      storage: 20Gi
```

`ReadWriteOnce` 表示卷可以被一个节点上的工作负载按读写方式挂载，不代表只能有一个 Pod 访问，具体细节由存储驱动决定。

StorageClass 决定卷如何动态创建：云盘类型、加密、回收策略、文件系统等应由集群管理员定义。

## 3. Pod 挂载 PVC

```yaml
spec:
  containers:
    - name: orders
      volumeMounts:
        - name: data
          mountPath: /data
  volumes:
    - name: data
      persistentVolumeClaim:
        claimName: orders-data
```

挂载后应用只关心文件路径，不关心底层是云盘、本地盘还是网络存储。

## 4. 检查绑定状态

```bash
kubectl get pvc -n prod
kubectl describe pvc orders-data -n prod
kubectl get pv
kubectl get storageclass
```

PVC 一直 `Pending` 时，检查：

- StorageClass 名称是否存在。
- 集群是否支持动态供给。
- 剩余容量是否足够。
- 节点可用区是否和云盘可用区不一致。
- 原有 PV 的访问模式是否符合请求。

## 5. StatefulSet 使用独立存储

Deployment 的副本通常共享或互换存储；StatefulSet 可以为每个实例生成独立 PVC：

```yaml
volumeClaimTemplates:
  - metadata:
      name: data
    spec:
      accessModes:
        - ReadWriteOnce
      resources:
        requests:
          storage: 20Gi
```

每个 Pod 会形成稳定身份和对应的数据卷，例如 `data-orders-0`。但 Kubernetes 不会自动完成数据库备份、主从复制和数据一致性恢复。

## 6. 删除与回收

PVC 删除后，PV 回收策略可能是保留、删除或动态释放；不要在生产中试图用删除 PVC 的方式确认清理行为。

上线前确认：

- PVC 的回收策略。
- 数据备份频率和恢复演练。
- 是否允许跨可用区迁移。
- 是否需要快照。
- 删除命名空间是否会误删持久数据。

## 7. 参考文档

- Kubernetes 官方文档：Persistent Volumes — https://kubernetes.io/docs/concepts/storage/persistent-volumes/
- Kubernetes 官方文档：Storage Classes — https://kubernetes.io/docs/concepts/storage/storage-classes/
- Kubernetes 官方文档：StatefulSets — https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/
