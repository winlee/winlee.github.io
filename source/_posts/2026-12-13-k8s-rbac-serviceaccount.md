---
title: Kubernetes 上手笔记：ServiceAccount 与 RBAC
date: 2026-12-13
categories:
  - k8s
tags:
  - Kubernetes
  - RBAC
  - ServiceAccount
  - 安全
---

这篇文章只讲 Kubernetes 身份与权限：Pod 以什么身份访问 API，以及如何通过 RBAC 限制最小权限。

## 1. 用户和工作负载身份

集群区分两类身份：

- 人或外部系统通过用户、证书或云平台身份访问 API。
- Pod 使用 ServiceAccount 访问 API。

不需要访问 Kubernetes API 的应用，不应拥有 API Token。

```yaml
spec:
  serviceAccountName: orders
  automountServiceAccountToken: false
```

这会关闭默认自动挂载，降低凭据暴露面。

## 2. 创建 ServiceAccount

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: orders
  namespace: prod
```

Pod 在模板中引用：

```yaml
spec:
  serviceAccountName: orders
```

ServiceAccount 只表示身份，不表示权限。

## 3. Role 和 RoleBinding

Role 的权限只限于一个命名空间：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: orders-reader
  namespace: prod
rules:
  - apiGroups: [""]
    resources: ["pods", "services"]
    verbs: ["get", "list", "watch"]
```

RoleBinding 把权限授予身份：

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: orders-reader
  namespace: prod
subjects:
  - kind: ServiceAccount
    name: orders
    namespace: prod
roleRef:
  kind: Role
  name: orders-reader
  apiGroup: rbac.authorization.k8s.io
```

ClusterRole 和 ClusterRoleBinding 可以授予集群级资源权限，但应尽量避免授予工作负载。

## 4. 验证权限

```bash
kubectl auth can-i get pods --as system:serviceaccount:prod:orders -n prod
kubectl auth can-i delete pods --as system:serviceaccount:prod:orders -n prod
```

也可以批量检查用户、角色和绑定：

```bash
kubectl get role,rolebinding -n prod
kubectl describe rolebinding orders-reader -n prod
```

## 5. 最小权限原则

不要先创建一个带 `cluster-admin` 权限的服务账号再逐步排障。应先明确应用需要：

- 读哪些资源。
- 哪些 namespace。
- 是否需要 watch。
- 是否需要 create、update 或 delete。
- 是否只需要外部云平台权限而不是 Kubernetes 权限。

生产中常见风险包括：

- 工作负载拥有节点级或 Secret 读取权限。
- 开发者长期持有集群管理员 kubeconfig。
- 自动化工具和应用共用同一个高权限账号。
- 服务账号被设置为默认账号。

## 6. 参考文档

- Kubernetes 官方文档：RBAC Authorization — https://kubernetes.io/docs/reference/access-authn-authz/rbac/
- Kubernetes 官方文档：Configure Service Accounts — https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/
