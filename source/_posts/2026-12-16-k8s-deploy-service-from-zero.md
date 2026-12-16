---
title: Kubernetes 上手笔记：从零部署一个 Go 服务
date: 2026-12-16
categories:
  - k8s
tags:
  - Kubernetes
  - Deployment
  - Service
  - Ingress
  - Go
  - 部署
---

这篇文章用一条完整链路演示如何把一个容器化 Go Web 服务部署到 Kubernetes：构建镜像、编写 Deployment、通过 Service 暴露端口、用 Ingress 对外提供域名，并补齐配置、探针、资源限制与发布验证。目标不是背 YAML，而是理解每个对象解决了什么问题，以及线上部署时要检查哪些关键点。

## 1. 一次部署先看全景

部署一个 Web 服务至少要经过三个层次：控制面把期望状态下发到节点，工作负载把镜像启动成 Pod，网络对象把流量路由到 Pod。

```mermaid
flowchart LR
    DEV[开发者] -->|kubectl apply| API[kube-apiserver]
    API --> DEPLOY[Deployment 控制器]
    DEPLOY --> POD[Pod 组]
    POD --> SVC[Service]
    SVC --> INGRESS[Ingress]
    INGRESS --> USER[用户]

    USER -->|域名和路径| INGRESS
    INGRESS -->|ClusterIP| SVC
    SVC -->|selector 匹配后端| POD
```

| 对象 | 主要职责 | 常见误区 |
|---|---|---|
| Pod | 最小运行单元，包含一个或多个容器 | 不建议直接长期单独运行，应交给 Deployment 管理 |
| Deployment | 声明副本数、镜像和滚动更新策略 | `selector` 必须匹配 `template.metadata.labels` |
| ReplicaSet | 维持指定数量的 Pod 副本 | 通常由 Deployment 自动创建，不需要手写 |
| Service | 为一组 Pod 提供稳定访问入口 | `selector` 不匹配时，Service 会有但没有 Endpoint |
| Ingress | 埗名和路径到 Service 的七层路由 | 集群需要 Ingress Controller 执行配置 |
| ConfigMap / Secret | 分离普通配置和敏感配置 | 修改 ConfigMap 后，环境变量注入不会自动热更新 |

## 2. 准备一个 Go 服务镜像

下面以一个监听 `8080` 端口的 Go HTTP 服务为例。示例提供首页、存活探针和就绪探针，并监听 `SIGTERM` 做优雅退出：

```go
package main

import (
    "context"
    "log"
    "net/http"
    "os/signal"
    "syscall"
    "time"
)

func main() {
    mux := http.NewServeMux()
    mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
        w.Header().Set("Content-Type", "text/plain; charset=utf-8")
        w.WriteHeader(http.StatusOK)
        _, _ = w.Write([]byte("Hello from Go on Kubernetes\n"))
    })
    mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
        w.WriteHeader(http.StatusOK)
    })
    mux.HandleFunc("/readyz", func(w http.ResponseWriter, r *http.Request) {
        w.WriteHeader(http.StatusOK)
    })

    server := &http.Server{Addr: ":8080", Handler: mux}
    go func() {
        log.Printf("server listening on %s", server.Addr)
        if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
            log.Fatal(err)
        }
    }()

    ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
    defer stop()
    <-ctx.Done()

    shutdownCtx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
    defer cancel()
    if err := server.Shutdown(shutdownCtx); err != nil {
        log.Printf("graceful shutdown failed: %v", err)
    }
}
```

生产镜像使用多阶段构建，把 Go 编译环境和运行镜像分开：

```dockerfile
FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY main.go ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /app/server .

FROM alpine:3.21
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/server /app/server
USER app
WORKDIR /app
EXPOSE 8080
ENTRYPOINT ["/app/server"]
```

示例中的 `go.mod` 最简单只需要模块声明：

```text
module example/orders

go 1.24
```

构建并推送镜像：

```bash
docker build -t registry.example.com/orders:v1.0.0 .
docker push registry.example.com/orders:v1.0.0
```

镜像标签建议用版本号或不可变摘要，不要在生产中长期使用 `latest`。因为容器入口是二进制本身，Go 服务会直接作为 PID 1 收到 Kubernetes 发出的 `SIGTERM`。

## 3. 编写 Namespace、ConfigMap 和 Secret

生产环境不要把所有对象直接创建在 `default` 命名空间。先创建独立命名空间，再拆分普通配置和敏感配置：

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: prod
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: orders-config
  namespace: prod
data:
  APP_PORT: "8080"
  LOG_LEVEL: "info"
  APP_ENV: "prod"
---
apiVersion: v1
kind: Secret
metadata:
  name: orders-secret
  namespace: prod
type: Opaque
stringData:
  DB_PASSWORD: "replace-me"
```

注意：`Secret` 只是 base64 编码，不等于强加密。生产环境通常还需要限制 RBAC、启用外部 Secret 管理器，并避免把真实密码提交到 Git。

## 4. 编写 Deployment

Deployment 定义应用容器、副本数、探针、资源和优雅退出参数：

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: orders
  namespace: prod
  labels:
    app: orders
spec:
  replicas: 3
  revisionHistoryLimit: 5
  progressDeadlineSeconds: 600
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 0
  selector:
    matchLabels:
      app: orders
  template:
    metadata:
      labels:
        app: orders
        version: v1.0.0
    spec:
      terminationGracePeriodSeconds: 40
      containers:
        - name: orders
          image: registry.example.com/orders:v1.0.0
          imagePullPolicy: IfNotPresent
          ports:
            - name: http
              containerPort: 8080
          envFrom:
            - configMapRef:
                name: orders-config
            - secretRef:
                name: orders-secret
          resources:
            requests:
              cpu: 200m
              memory: 256Mi
            limits:
              cpu: "1"
              memory: 512Mi
          startupProbe:
            httpGet:
              path: /healthz
              port: http
            failureThreshold: 30
            periodSeconds: 2
          readinessProbe:
            httpGet:
              path: /readyz
              port: http
            periodSeconds: 5
            failureThreshold: 2
          livenessProbe:
            httpGet:
              path: /healthz
              port: http
            periodSeconds: 10
            failureThreshold: 3
          lifecycle:
            preStop:
              exec:
                command: ["/bin/sh", "-c", "sleep 5"]
      imagePullSecrets:
        - name: regcred
```

三种探针的职责不同：

- `startupProbe`：应用启动阶段未完成时，不执行 liveness 和 readiness。
- `readinessProbe`：失败只让 Pod 从 Service 后端摘除，不会重启容器。
- `livenessProbe`：失败会重启容器，阈值过低会把偶发依赖抖动放大成重启风暴。

当应用启动正常后，`kubectl get pod` 应看到 `READY=1/1`；否则先看事件和日志，不要盲目重启。

## 5. 用 Service 暴露 Pod

Deployment 生成的 Pod IP 会随重建变化，因此需要 Service 提供稳定入口：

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
      targetPort: http
```

这里有两个容易混淆的端口：

- `port: 80`：Service 的集群访问端口。
- `targetPort: http`：转发到 Pod 的命名端口，也就是容器中的 `8080`。

在集群内，可以直接通过稳定名称访问：

```text
http://orders.prod.svc.cluster.local
```

同一命名空间内也可以简写为 `http://orders`。`ClusterIP` 默认只能从集群内部访问，NodePort 和 LoadBalancer 适合特定场景，但公有云中会产生额外费用。

## 6. 用 Ingress 暴露域名

如果要通过域名和 HTTP 路由访问，需要集群中已安装 Ingress Controller，例如 NGINX Ingress Controller：

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: orders
  namespace: prod
spec:
  ingressClassName: nginx
  rules:
    - host: orders.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: orders
                port:
                  number: 80
  tls:
    - hosts:
        - orders.example.com
      secretName: orders-tls
```

Ingress 负责域名和路径转发，Service 负责选后端，Deployment 负责维护 Pod。三个对象缺一不可，并且域名需要先解析到 Ingress Controller 的对外地址或负载均衡器。

## 7. 一次完整的申请与发布流程

按顺序创建所有对象：

```bash
kubectl apply -f namespace.yaml
kubectl apply -f configmap-secret.yaml
kubectl apply -f deployment.yaml
kubectl apply -f service.yaml
kubectl apply -f ingress.yaml

kubectl -n prod get pod,deploy,svc,ingress
kubectl -n prod rollout status deployment/orders --timeout=10m
```

发布新镜像时，推荐只更新镜像，不手改 Deployment 副本：

```bash
kubectl -n prod set image deployment/orders orders=registry.example.com/orders:v1.1.0
kubectl -n prod rollout status deployment/orders --timeout=10m
```

回滚到上一版本：

```bash
kubectl -n prod rollout undo deployment/orders
kubectl -n prod rollout history deployment/orders
```

回滚前先确认错误发生在镜像、配置还是数据库兼容性；单纯回滚应用，未回滚的数据表变更仍可能出问题。

## 8. 发布前必须核查的清单

### 8.1 YAML 是否能被控制面接受

```bash
kubectl apply --dry-run=client -f deployment.yaml
kubectl apply --dry-run=server -f deployment.yaml
```

`dry-run=server` 能更接近真实创建，但仍以集群支持的 API 字段为准。

### 8.2 Pod 是否真的 Ready

```bash
kubectl -n prod get pod -o wide
kubectl -n prod describe pod <pod-name>
```

重点看：`Events`、容器状态、`READY`、镜像拉取和探针失败原因。

### 8.3 Service 是否有后端地址

```bash
kubectl -n prod get endpointslice -l kubernetes.io/service-name=orders
kubectl -n prod get endpoints orders
kubectl -n prod run debug --rm -it --image=curlimages/curl -- \
  curl -sS http://orders/healthz
```

如果 EndpointSlice 为空，优先检查：

- Deployment 中的 `labels` 是否与 Service 的 `selector` 一致。
- Pod 是否处于 Ready 状态。
- `targetPort` 是否真的监听在容器中。

### 8.4 网络是否能从入口到达服务

```bash
kubectl -n prod get ingress orders
kubectl -n prod describe ingress orders
curl -Iv https://orders.example.com/healthz
```

若集群内可以访问 Service、集群外却不通，应继续检查：DNS、Ingress Controller、负载均衡器地址、证书和 NetworkPolicy。

## 9. 常见故障速查

| 现象 | 常见原因 | 首选检查 |
|---|---|---|
| `Pending` | 资源不足、节点选择不匹配、PVC 未绑定 | `kubectl describe pod` 查看 Scheduling Events |
| `ImagePullBackOff` | 镜像不存在、tag 错误、私有仓库凭证缺失 | 镜像名、`imagePullSecrets`、节点出网 |
| `CrashLoopBackOff` | 启动失败、配置缺失、内存不足 | `kubectl logs --previous` 和退出状态 |
| `0/1 Ready` | readiness 或 startup probe 失败 | `describe pod` 和探针接口日志 |
| Service 无响应 | selector 不匹配或 Pod 未 Ready | EndpointSlice 和网络策略 |
| 发布卡住 | 新 Pod 无法 Ready 或 Probe 太慢 | `rollout status`、Deployment Events |
| 502 偶发 | 终止期移除传播慢、应用未处理 SIGTERM | preStop、宽限期、应用关闭逻辑 |

## 10. 部署标准的最小闭环

如果第一次部署，先记住一个稳定的最小闭环：

1. 镜像能独立启动，并提供 `/healthz` 和 `/readyz`。
2. Deployment 至少设置资源 `requests`、`limits` 和三种探针。
3. Service 的 `selector` 与 Pod labels 精确匹配。
4. Ingress 使用正确的 Service 名称与端口。
5. 发布后用 `rollout status` 确认完成。
6. 用入口地址做真实健康检查，而不只看 Pod 状态。
7. 保留上一版本镜像并验证回滚命令可用。

部署不是把 YAML 执行一次，而是让镜像、配置、探针、网络、存储和回滚机制共同形成可重复、可观测、可恢复的发布流程。

## 11. 参考文档

- Kubernetes 官方文档：Deployments — https://kubernetes.io/docs/concepts/workloads/controllers/deployment/
- Kubernetes 官方文档：Pods — https://kubernetes.io/docs/concepts/workloads/pods/
- Kubernetes 官方文档：Services — https://kubernetes.io/docs/concepts/services-networking/service/
- Kubernetes 官方文档：Ingress — https://kubernetes.io/docs/concepts/services-networking/ingress/
- Kubernetes 官方文档：ConfigMaps — https://kubernetes.io/docs/concepts/configuration/configmap/
- Kubernetes 官方文档：Secrets — https://kubernetes.io/docs/concepts/configuration/secret/
- Kubernetes 官方文档：Liveness, Readiness and Startup Probes — https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/
- Kubernetes 官方文档：Resource Management for Pods and Containers — https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/
