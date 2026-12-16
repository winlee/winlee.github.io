---
title: Kubernetes 上手笔记：Pod 优雅退出、核心配置与故障排查
date: 2026-12-16
categories:
  - k8s
tags:
  - Kubernetes
  - Pod
  - preStop
  - 优雅退出
  - 滚动更新
---

这篇文章要解决一个很具体的问题：服务上了 K8s 之后，每次发布或缩容都会零星冒出 502，而排查时发现应用日志里根本没有「收到关闭信号」的记录。根因通常落在两处——`preStop` 钩子和 `terminationGracePeriodSeconds`。下面从这两个点展开，再补齐日常配置、发布策略和排障路径，形成一条能直接用于上手的链路。

## 1. 先建立模型：集群里到底谁在干什么

看终止流程之前必须先知道是哪些组件在配合，否则时序图只是背下来。

```mermaid
sequenceDiagram
    participant U as 用户/Deployment
    participant API as kube-apiserver
    participant CM as kube-controller-manager
    participant S as kube-scheduler
    participant K as kubelet
    participant C as containerd

    U->>API: 创建或更新 Deployment
    API->>CM: watch 到期望状态变化
    CM->>API: 创建/更新 Pod 与 EndpointSlice 状态
    API->>S: 通知待调度 Pod
    S->>API: 绑定 Pod 到目标节点
    API->>K: watch 到该节点的新 Pod
    K->>C: 拉取镜像并启动容器
    C-->>K: 返回容器运行状态
    K->>API: 更新 Pod 状态与容器状态
```

| 组件 | 所在位置 | 职责 |
|---|---|---|
| kube-apiserver | 控制面 | 唯一入口，所有读写都经过它；本身无状态 |
| etcd | 控制面 | 集群唯一状态源，watch 事件的源头 |
| kube-scheduler | 控制面 | 为未绑定的 Pod 选节点，分 filter（可用节点）和 score（打分）两步 |
| kube-controller-manager | 控制面 | 跑各种 reconcile 循环，如 ReplicaSet、EndpointSlice、Node 控制器 |
| kubelet | 每个节点 | 节点上的「小经理」，管 Pod 生命周期、执行探针、执行 preStop、发信号 |
| kube-proxy | 每个节点 | 把 Service 规则下发成本机 iptables / IPVS 规则 |
| containerd | 每个节点 | 真正的容器运行时，负责起停容器、发信号 |

关键心智模型是 **reconcile**：除了 kubelet 在自己节点上做本地决策，其余控制器都在「读期望状态 → 比对实际状态 → 调优」的循环里，都是异步的、有延迟的。优雅退出之所以需要 `preStop`，本质原因就是「Pod 被标记删除」和「流量真的不再进来」这两件事不是同一个瞬间发生的。

## 2. Pod 终止的完整时序

下面这条链路是官方文档 `Termination of Pods` 给出的流程，把每一步的责任方标出来：

| 阶段 | 发生的事 | 责任方 |
|---|---|---|
| 1 | 发出删除请求，默认宽限期 30 秒；API 里写入「超过这个时间点即可强杀」 | kubectl → apiserver |
| 2 | Pod 状态显示 `Terminating`，kubelet 观察到带宽限期的终止标记，开始本地关停流程 | apiserver → kubelet |
| 3 | 执行 `preStop` 钩子（`terminationGracePeriodSeconds` 不为 0 时） | kubelet → containerd |
| 4 | 钩子结束后，向容器内 PID 1 发送 TERM 信号（或镜像 `STOPSIGNAL` 指定的信号） | kubelet → containerd |
| 5 | 同时，控制面把该 Pod 从 EndpointSlice 里标记为 terminating，`ready` 置为 false，负载均衡不再把常规流量给它 | EndpointSlice 控制器 |
| 6 | 宽限期到点仍有进程存活 → SIGKILL | kubelet |
| 7 | Pod 进入终态（`Failed` / `Succeeded`），对象才从 API 中删除 | kubelet → apiserver |

有三个容易被忽略的细节，恰好是面试和线上问题的高发点：

- **第 3 步和第 5 步是并行的**。preStop 在执行时，Pod 已经不可用了，但流量摘除的传播有延迟，这段「两边都不确定」的窗口就是 502 的来源。
- **容器的 TERM 信号是异步、无序下发的**。官方明确说明不保证各容器的处理顺序；如果顺序重要，要么用 preStop 做同步，要么改用原生 sidecar（`restartPolicy: Always` 的 init container），kubelet 会等最后一个主容器完全终止后才给 sidecar 发 TERM，并按定义逆序终止。
- **kubelet 或容器运行时在等待期间重启，会从头重来一次完整宽限期**，不是接着剩余时间算。

## 3. preStop 与 terminationGracePeriodSeconds

### 3.1 语义边界

`terminationGracePeriodSeconds` 是从删除标记写入到 SIGKILL 的总预算，默认 **30 秒**。它包含 preStop 的执行时间，不是额外叠加的。官方文档补充了一个兜底行为：如果宽限期到点时 preStop 还在跑，kubelet 会申请一次 **2 秒的临时延长**，然后强杀。

由此得到预算公式：

```text
terminationGracePeriodSeconds > preStop 耗时 + 应用处理存量请求耗时 + 传播余量(建议 3~5s)
```

反过来算一下常见配置：preStop 5s + 应用优雅关闭 20s + 余量 5s = 30s，刚好贴边，一旦慢查询拖长就直接被 SIGKILL，表现出来就是「偶发 502 + 日志断在中间」。所以配 40s 更稳。

### 3.2 两种写法

```yaml
spec:
  terminationGracePeriodSeconds: 40
  containers:
    - name: app
      image: registry.example.com/app:v1.2.0
      lifecycle:
        preStop:
          exec:
            command: ["/bin/sh", "-c", "sleep 5"]
```

```yaml
      lifecycle:
        preStop:
          httpGet:
            path: /shutdown
            port: 8080
```

`exec` 的坑在于镜像：distroless、scratch、chaos 精简镜像里没有 `/bin/sh`，`exec` 会直接失败（kubelet 只记录事件，不会阻止终止），钩子等于没配。这类镜像改用 `httpGet`，调一个「先把 readiness 置失败，再等几秒」的接口，效果等价且不依赖 shell。

### 3.3 为什么 sleep 5 能解决问题，以及它已经不够好了

传统解释是：kube-proxy 监听 EndpointSlice 变化并下发 iptables 规则存在毫秒到秒级延迟，Ingress、云负载均衡的 target 同步更慢，所以先让应用「活着但不再接新流量」，等规则收敛完再发 TERM。

新版本这个前提部分被削弱了：从 v1.26 起，终止中的端点不会被立即移出 EndpointSlice，而是带上 terminating 状态、`ready` 恒为 false，同时暴露一个 `serving` 条件供需要排空连接的场景判断。也就是说，规范的 LB 本来就不会再把新流量给它。

但实践中仍然建议保留短 preStop，原因很实在：集群外的网关、老版本 Ingress Controller、自建四层代理不一定按新语义消费这个状态；长连接（gRPC 流、WebSocket、SSE）也不会因为端点变 false 就立刻断开。sleep 的成本是几秒，收益是消除一整类偶发 502，性价比依然成立。**与版本相关**，集群组件版本越新、链路越短，sleep 越可以缩短甚至去掉。

## 4. 应用侧要配合的三件事

preStop 只是让应用多活几秒，真正把请求处理完的还是应用自己。

### 4.1 Go 服务标准写法

```go
func main() {
	srv := &http.Server{Addr: ":8080", Handler: mux}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	go func() {
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal(err)
		}
	}()

	<-ctx.Done() // 收到 SIGTERM

	// 1) 若有 /readyz，先置为失败，让端点尽快摘除
	// 2) 再优雅关闭：停止接受新连接，等待存量请求跑完
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("graceful shutdown timeout: %v", err)
	}

	db.Close()      // 关闭连接池
	producer.Flush() // 提交 offset / flush 日志
}
```

超时值必须小于 `terminationGracePeriodSeconds` 减去 preStop 时长，否则应用还没来得及关完就被 SIGKILL。

### 4.2 PID 1 必须能收到信号

Dockerfile 用 shell 形式 `CMD java -jar app.jar`，PID 1 是 `sh`，而 `sh` 不会把 SIGTERM 转发给子进程。结果是应用永远收不到关闭信号，硬扛 30 秒后被 SIGKILL，每次发布都掉请求。修法：改成 exec 形式 `CMD ["java","-jar","app.jar"]`，或在启动命令前加 `tini` / `--init`。

### 4.3 停止信号不一定是 SIGTERM

容器运行时默认发 SIGTERM（containerd、CRI-O 一致），但会优先遵循镜像里的 `STOPSIGNAL` 指令。如果需要 Pod 级别覆盖，v1.33 起有 `ContainerStopSignals` 特性门控（Alpha，默认关闭），可在 `lifecycle.stopSignal` 指定，且要求 `spec.os.name` 存在。**与版本相关**，生产上不要依赖未 GA 的字段。

## 5. 核心配置清单

一个带注释的 Deployment 模板，覆盖日常 90% 的字段：

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: app
  namespace: prod
  labels: { app: app }
spec:
  replicas: 3
  revisionHistoryLimit: 5          # 默认 10
  progressDeadlineSeconds: 600     # 默认 600，超过则判定发布失败
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1                  # 允许多起 1 个
      maxUnavailable: 0            # 发布期不允许少，先扩后缩
  selector:
    matchLabels: { app: app }      # 必须与 template.labels 一致，创建后不可改
  template:
    metadata:
      labels: { app: app }
    spec:
      terminationGracePeriodSeconds: 40
      serviceAccountName: app-sa
      nodeSelector: { disktype: ssd }
      tolerations:
        - key: dedicated
          operator: Equal
          value: app
          effect: NoSchedule
      topologySpreadConstraints:   # 打散到不同可用区
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: ScheduleAnyway
          labelSelector: { matchLabels: { app: app } }
      containers:
        - name: app
          image: registry.example.com/app:v1.2.0
          imagePullPolicy: IfNotPresent
          ports: [{ containerPort: 8080 }]
          resources:
            requests: { cpu: 500m, memory: 512Mi }  # 影响调度与 QoS
            limits: { cpu: "1", memory: 1Gi }       # 超内存 OOMKilled，超 CPU 被限流
          envFrom:
            - configMapRef: { name: app-config }
            - secretRef: { name: app-secret }
          volumeMounts:
            - { name: data, mountPath: /data }
          lifecycle:
            preStop:
              exec:
                command: ["/bin/sh", "-c", "sleep 5"]
          readinessProbe:        # 决定是否接流量，失败只摘除不重启
            httpGet: { path: /readyz, port: 8080 }
            periodSeconds: 5
            failureThreshold: 1
          livenessProbe:         # 决定是否重启，失败会杀容器
            httpGet: { path: /healthz, port: 8080 }
            periodSeconds: 10
            failureThreshold: 3
          startupProbe:          # 启动慢的应用必备
            httpGet: { path: /healthz, port: 8080 }
            failureThreshold: 30 # 30 × 2s，最多容忍 60s 启动
            periodSeconds: 2
      volumes:
        - name: data
          persistentVolumeClaim: { claimName: app-pvc }
      imagePullSecrets: [{ name: regcred }]
```

其余对象只需记住各自的边界：

| 对象 | 职责 | 关键点 |
|---|---|---|
| Service | 一组 Pod 的稳定 VIP + 四层负载 | 靠 `selector` 选 Pod；类型 ClusterIP / NodePort / LoadBalancer / Headless（`clusterIP: None`，给 StatefulSet 用） |
| Ingress | 七层路由，域名/路径 → Service | 必须有 Ingress Controller 才生效 |
| ConfigMap / Secret | 拆分配置与敏感信息 | 挂成 volume 会随 kubelet 周期同步更新，注入成 env 不会变，必须重启 |
| PVC / StorageClass | 存储申请与供给 | `ReadWriteOnce` 只能单节点读写 |
| StatefulSet | 有状态负载 | 稳定域名 `pod-0.svc`、按序启停、`volumeClaimTemplates` 独立存储 |
| DaemonSet | 每节点一份 | 日志采集、CNI、监控 agent |
| Job / CronJob | 一次性 / 定时任务 | 注意 `concurrencyPolicy` 与 `startingDeadlineSeconds` |
| HPA | 按指标扩缩容 | 依赖 metrics-server，且必须设 requests 才能算利用率 |

**资源与 QoS**：requests 等于 limits 为 `Guaranteed`，最稳、最后被驱逐；只设 requests 为 `Burstable`；都不设为 `BestEffort`，最先被驱逐。CPU 是可压缩资源，超限只是被节流；内存不可压缩，超 limit 直接 OOMKilled。

## 6. 零中断发布

滚动更新时，「新 Pod 起来」和「旧 Pod 退出」是两条链，任何一条断都会掉请求：

- **入口侧**：`maxSurge: 1` + `maxUnavailable: 0`，保证先有新的 Ready 实例再动旧的；`readinessProbe` 决定新 Pod 何时接流量，探针太松会把流量打给还没热好的实例。
- **出口侧**：`preStop` 拖住 + 应用处理 SIGTERM + 足够的宽限期，保证旧实例退出前把存量请求做完。
- **兜底**：`PodDisruptionBudget` 限制节点驱逐、集群升级时的并发下线数，这是滚动更新管不到的场景。

## 7. 排障路径

| 现象 | 第一步 | 常见根因 |
|---|---|---|
| Pod 长时间 `Pending` | `kubectl describe pod` 看 Events 里的 `FailedScheduling` | 资源不足、nodeSelector/affinity 不匹配、taint 没有对应 toleration、PVC 未绑定 |
| `CrashLoopBackOff` | `kubectl logs --previous` 看上个容器日志 | 配置缺失、依赖连不上、`OOMKilled`（看 `Last State` 的 Reason）、被 liveness 误杀（Events 里有 `Liveness probe failed`） |
| `ImagePullBackOff` | `describe` 看拉取报错 | 镜像名/tag 错、私有仓库缺 `imagePullSecrets`、节点出网受限 |
| Service 访问不通 | `kubectl get endpoints <svc>` 有没有后端地址 | selector 不匹配、Pod 未 Ready、`targetPort` 写错、NetworkPolicy 拦截、CoreDNS 异常 |
| 发布后偶发 502 | 看旧 Pod 是否被 SIGKILL（`Last State` 为 `Error`、exit 137） | preStop 缺失、宽限期小于应用关闭耗时、PID 1 不转发 SIGTERM |
| 配置改了不生效 | 确认注入方式 | env 注入不会热更新；volume 挂载要应用自己 watch 文件 |

exit code 137 = 128 + 9，即被 SIGKILL；143 = 128 + 15，是收到 SIGTERM 后正常退出。这两个数字在判断「优雅退出有没有生效」时非常有用。

## 8. 上手实验

装 `kind` 或 `minikube` 起单机集群，五个实验串起来就能把上面的机制跑通：

```bash
# 0. 基础动作
kubectl create deploy web --image=nginx --replicas=3
kubectl get pod -w
kubectl get endpoints web -w          # 观察后端地址增删

# 1. 加 preStop sleep 10，观察 Terminating 挂多久
kubectl delete pod <name>

# 2. 造一个不处理 SIGTERM 的容器，观察 30 秒后被 SIGKILL
#    CMD ["sh","-c","..."] 形式，PID 1 是 sh，不转发信号

# 3. readiness 失败：摘流量但不重启
#    4. liveness 失败：容器被重启，RESTARTS 增长
# 5. limits.memory 设 32Mi 跑 nginx，看 OOMKilled
kubectl describe pod <name> | grep -A5 "Last State"
```

判断标准很简单：实验 1 里 `Terminating` 的停留时间应该接近 preStop 时长；实验 5 里 `Last State.Reason` 必须是 `OOMKilled`。亲手看过一次，比读十篇笔记都牢。

## 9. 参考文档

- Kubernetes 官方文档：Termination of Pods — https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/
- Kubernetes 官方文档：Pod Lifecycle — https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/
- Kubernetes 官方文档：Container Lifecycle Hooks — https://kubernetes.io/docs/concepts/containers/container-lifecycle-hooks/
- Kubernetes 教程：Pods And Endpoints Termination Flow — https://kubernetes.io/docs/tutorials/services/pods-and-endpoint-termination-flow/
- Kubernetes 官方文档：Liveness, Readiness and Startup Probes — https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/
- Kubernetes 官方文档：Managing Resources for Containers — https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/
- Kubernetes 官方文档：Deployments — https://kubernetes.io/docs/concepts/workloads/controllers/deployment/
- Kubernetes 官方文档：Service — https://kubernetes.io/docs/concepts/services-networking/service/

> （注：部分内容由豆包 AI 生成）