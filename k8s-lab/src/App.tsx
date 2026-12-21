import { useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowLeft, ArrowRight, Box, Check, ChevronDown,
  CircleAlert, Cloud, Code2, Container, Copy, Cpu, Database, GitBranch,
  Globe2, Layers3, Network, Pause, Play, RotateCcw, Server, ShieldCheck,
  Terminal, X,
} from 'lucide-react';

type Step = {
  title: string;
  actor: string;
  detail: string;
  note: string;
  code?: string;
  sampleId?: string;
  edges?: string[];
  active?: string[];
  fault?: string;
};
type CodeSample = { id: string; label: string; language: string; code: string };
type FlowEdge = { id: string; from: string; to: string; label: string };
type Scenario = {
  id: string;
  title: string;
  subtitle: string;
  icon: typeof Box;
  color: string;
  nodes: { id: string; label: string; sub: string; icon: typeof Box; group?: string }[];
  edges: FlowEdge[];
  codeSamples: CodeSample[];
  steps: Step[];
  faults: { id: string; name: string; description: string; at: number; steps: Step[] }[];
};

const scenarios: Scenario[] = [
  {
    id: 'deploy', title: '部署一个 Go 服务', subtitle: '从容器镜像到用户请求的完整发布路径', icon: Cloud, color: 'cyan',
    nodes: [
      { id: 'dev', label: '开发者', sub: '源码 / kubectl', icon: Terminal },
      { id: 'api', label: 'API Server', sub: '集群入口', icon: Globe2, group: 'control' },
      { id: 'controller', label: 'Deployment', sub: '期望副本数', icon: Layers3, group: 'control' },
      { id: 'scheduler', label: 'Scheduler', sub: '选择节点', icon: Cpu, group: 'control' },
      { id: 'kubelet', label: 'kubelet', sub: '节点代理', icon: Server, group: 'node' },
      { id: 'runtime', label: 'containerd', sub: '容器运行时', icon: Container, group: 'node' },
      { id: 'pod', label: 'Go Pod', sub: 'Running / Ready', icon: Box, group: 'node' },
      { id: 'service', label: 'Service', sub: '稳定集群入口', icon: Network },
      { id: 'user', label: '用户请求', sub: 'HTTP :443', icon: Globe2 },
    ],
    edges: [
      { id: 'image-push', from: 'dev', to: 'runtime', label: 'push image' },
      { id: 'apply', from: 'dev', to: 'api', label: 'apply' },
      { id: 'watch-deploy', from: 'api', to: 'controller', label: 'watch' },
      { id: 'create-pods', from: 'controller', to: 'api', label: 'create Pod' },
      { id: 'watch-pod', from: 'api', to: 'scheduler', label: 'unscheduled Pod' },
      { id: 'bind-pod', from: 'scheduler', to: 'api', label: 'bind Node' },
      { id: 'kubelet-watch', from: 'api', to: 'kubelet', label: 'watch assigned Pod' },
      { id: 'cri-call', from: 'kubelet', to: 'runtime', label: 'CRI' },
      { id: 'start-pod', from: 'runtime', to: 'pod', label: 'start container' },
      { id: 'ready-status', from: 'kubelet', to: 'api', label: 'Ready status' },
      { id: 'request-service', from: 'user', to: 'service', label: 'HTTP request' },
      { id: 'service-pod', from: 'service', to: 'pod', label: 'select Ready endpoint' },
    ],
    codeSamples: [
      { id: 'go', label: 'Go 服务', language: 'go', code: 'package main\n\nimport (\n  "context"\n  "log"\n  "net/http"\n  "os/signal"\n  "syscall"\n  "time"\n)\n\nfunc main() {\n  mux := http.NewServeMux()\n  mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {\n    w.WriteHeader(http.StatusOK)\n  })\n  mux.HandleFunc("/readyz", func(w http.ResponseWriter, _ *http.Request) {\n    w.WriteHeader(http.StatusOK)\n  })\n  mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {\n    _, _ = w.Write([]byte("hello from Go\\n"))\n  })\n\n  server := &http.Server{Addr: ":8080", Handler: mux}\n  go func() {\n    if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {\n      log.Fatal(err)\n    }\n  }()\n\n  ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM)\n  defer stop()\n  <-ctx.Done()\n  shutdownCtx, cancel := context.WithTimeout(context.Background(), 25*time.Second)\n  defer cancel()\n  _ = server.Shutdown(shutdownCtx)\n}' },
      { id: 'dockerfile', label: 'Dockerfile', language: 'dockerfile', code: 'FROM golang:1.24-alpine AS build\nWORKDIR /src\nCOPY go.mod main.go ./\nRUN CGO_ENABLED=0 GOOS=linux go build -o /app/server .\n\nFROM alpine:3.21\nRUN addgroup -S app && adduser -S app -G app\nCOPY --from=build --chown=app:app /app/server /app/server\nUSER app\nEXPOSE 8080\nENTRYPOINT ["/app/server"]' },
      { id: 'deployment', label: 'Deployment', language: 'yaml', code: 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: orders\nspec:\n  replicas: 3\n  selector:\n    matchLabels: { app: orders }\n  template:\n    metadata:\n      labels: { app: orders }\n    spec:\n      containers:\n        - name: orders\n          image: registry.example.com/orders:v1.2.0\n          ports:\n            - containerPort: 8080\n          readinessProbe:\n            httpGet: { path: /readyz, port: 8080 }\n          resources:\n            requests: { cpu: 250m, memory: 256Mi }' },
      { id: 'service', label: 'Service / Ingress', language: 'yaml', code: 'apiVersion: v1\nkind: Service\nmetadata:\n  name: orders\nspec:\n  selector:\n    app: orders\n  ports:\n    - port: 80\n      targetPort: 8080\n---\napiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata:\n  name: orders\nspec:\n  rules:\n    - host: orders.example.com\n      http:\n        paths:\n          - path: /\n            pathType: Prefix\n            backend:\n              service:\n                name: orders\n                port: { number: 80 }' },
    ],
    steps: [
      { title: '构建并推送镜像', actor: '开发者 / CI', detail: 'Go 源码编译成静态二进制，打包为镜像并推送到集群可访问的仓库。推荐固定版本或 digest，不用 latest。', note: '镜像推送在集群外完成；Kubernetes 后续只负责拉取和运行镜像。', code: 'CGO_ENABLED=0 GOOS=linux go build -o server .\ndocker build -t registry.example.com/orders:v1.2.0 .\ndocker push registry.example.com/orders:v1.2.0', sampleId: 'go', edges: ['image-push'], active: ['dev'] },
      { title: '提交 Deployment', actor: 'kubectl → API Server', detail: 'kubectl 将 Deployment 对象发送到 API Server。API Server 校验请求并将期望状态持久化到 etcd。', note: 'API Server 是控制面入口；kubectl 不会直接调用 Scheduler 或 kubelet。', code: 'kubectl apply -f deployment.yaml\n\nreplicas: 3\nimage: registry.example.com/orders:v1.2.0', sampleId: 'deployment', edges: ['apply'], active: ['dev', 'api'] },
      { title: '控制器创建 ReplicaSet 和 Pod', actor: 'Deployment Controller', detail: 'Deployment Controller 观察到期望状态变化，通过 API Server 创建或更新 ReplicaSet；ReplicaSet 再保证 Pod 副本数。', note: 'Controller 是异步 reconcile 循环，不是 API Server 内的同步函数调用。', code: 'Deployment desired replicas: 3\nReplicaSet → create 3 Pods', sampleId: 'deployment', edges: ['watch-deploy', 'create-pods'], active: ['api', 'controller'] },
      { title: 'Scheduler 选择节点', actor: 'kube-scheduler', detail: 'Scheduler 观察到未绑定节点的 Pod，过滤不满足资源与约束的节点，为候选节点打分并完成绑定。', note: '调度只做节点选择与绑定，容器尚未启动。', code: 'Filter → Score → Bind\nrequests.cpu: 250m\nrequests.memory: 256Mi', sampleId: 'deployment', edges: ['watch-pod', 'bind-pod'], active: ['api', 'scheduler'] },
      { title: 'kubelet 拉取镜像并创建容器', actor: '节点 kubelet → CRI runtime', detail: '目标节点 kubelet 观察到绑定给本节点的 Pod，调用容器运行时接口，拉取镜像、创建并启动容器。', note: '镜像拉取由节点运行时执行；私有仓库需要 imagePullSecrets。', code: 'kubelet watches assigned Pod\nCRI: PullImage → CreateContainer → StartContainer', sampleId: 'dockerfile', edges: ['kubelet-watch', 'cri-call', 'start-pod'], active: ['scheduler', 'kubelet', 'runtime'] },
      { title: '探针通过，Pod 变为 Ready', actor: 'kubelet → API Server', detail: '启动探针保护慢启动应用；存活探针决定是否重启；就绪探针通过后，Pod 才进入 Service 可用后端。', note: 'readiness 失败会摘流，不会单独触发重启。', code: 'startupProbe: /healthz\nreadinessProbe: /readyz\nlivenessProbe: /healthz', sampleId: 'deployment', edges: ['ready-status'], active: ['kubelet', 'pod', 'api'] },
      { title: 'Service 将请求转发到 Pod', actor: 'Service / EndpointSlice', detail: 'Service selector 匹配 Pod 标签。EndpointSlice 维护可用 Pod 地址；集群网络实现将流量送到 Ready 后端。', note: 'Ingress 可再提供域名和七层路由；本步骤聚焦集群 Service 到 Pod。', code: 'Service selector: app=orders\nport 80 → targetPort 8080', sampleId: 'service', edges: ['request-service', 'service-pod'], active: ['pod', 'service', 'user'] },
    ],
    faults: [
      { id: 'image', name: '镜像拉取失败', description: '仓库认证缺失或标签拼错，容器无法创建；Pod 常见状态为 ErrImagePull / ImagePullBackOff。', at: 4, steps: [
        { title: '镜像拉取返回鉴权错误', actor: 'containerd → Registry', detail: '节点拿到 Pod spec 后尝试拉取镜像，但仓库返回未授权。容器还没有启动。', note: '查看 Pod Events 可区分认证失败、tag 不存在与网络问题。', code: 'kubectl describe pod <pod>\nEvents: Failed to pull image\nunauthorized: authentication required', active: ['kubelet', 'runtime'], fault: 'ImagePullBackOff' },
        { title: '修复凭据或镜像引用', actor: '运维 / 开发者', detail: '确认 image 名称、tag 与仓库地址；私有仓库创建 docker-registry Secret 并关联 imagePullSecrets。', note: '修复后 kubelet 会继续重试，不需要删除 Deployment。', code: 'kubectl create secret docker-registry regcred \\\n  --docker-server=registry.example.com \\\n  --docker-username=<user> \\\n  --docker-password=<token>\n\nimagePullSecrets:\n  - name: regcred', active: ['dev', 'api'] },
      ] },
      { id: 'schedule', name: '调度 Pending', description: '资源不足或硬约束不匹配，Scheduler 找不到可绑定节点。', at: 3, steps: [
        { title: '没有符合条件的节点', actor: 'kube-scheduler', detail: '所有节点至少违反一项要求，例如 CPU requests 放不下、nodeSelector 不匹配或节点带有未容忍污点。', note: 'Scheduler 不会为了满足副本数而忽略 required 约束。', code: 'kubectl describe pod <pod>\nWarning FailedScheduling\n0/3 nodes available: insufficient cpu', active: ['api', 'scheduler'], fault: 'Pending' },
        { title: '检查约束与可用容量', actor: '平台工程师', detail: '根据 Events 定位具体约束，评估调整 requests、扩容节点或修正标签/容忍度。不要只删除 Pod 重试。', note: 'requests 影响调度；limits 不预留调度容量。', code: 'kubectl get nodes\nkubectl describe node <node>\nkubectl top nodes\nkubectl get pod -o wide', active: ['scheduler', 'dev'] },
      ] },
    ],
  },
  {
    id: 'components', title: 'Kubernetes 组件协作', subtitle: '期望状态如何被控制面逐步落实', icon: GitBranch, color: 'violet',
    nodes: [
      { id: 'user', label: 'kubectl / 用户', sub: '提交声明', icon: Terminal },
      { id: 'api', label: 'kube-apiserver', sub: '认证 / 校验 / API', icon: Globe2, group: 'control' },
      { id: 'etcd', label: 'etcd', sub: '持久化集群状态', icon: Database, group: 'control' },
      { id: 'controller', label: 'Controllers', sub: '持续 reconcile', icon: GitBranch, group: 'control' },
      { id: 'scheduler', label: 'Scheduler', sub: '绑定节点', icon: Cpu, group: 'control' },
      { id: 'kubelet', label: 'kubelet', sub: '节点期望状态', icon: Server, group: 'node' },
      { id: 'runtime', label: 'CRI Runtime', sub: '管理容器', icon: Container, group: 'node' },
    ],
    edges: [
      { id: 'request-api', from: 'user', to: 'api', label: 'HTTPS API' },
      { id: 'api-etcd', from: 'api', to: 'etcd', label: 'persist / watch' },
      { id: 'etcd-api', from: 'etcd', to: 'api', label: 'state event' },
      { id: 'api-controller', from: 'api', to: 'controller', label: 'watch changes' },
      { id: 'controller-api', from: 'controller', to: 'api', label: 'reconcile writes' },
      { id: 'api-scheduler', from: 'api', to: 'scheduler', label: 'unscheduled Pod' },
      { id: 'scheduler-api', from: 'scheduler', to: 'api', label: 'bind Node' },
      { id: 'api-kubelet', from: 'api', to: 'kubelet', label: 'assigned Pod watch' },
      { id: 'kubelet-runtime', from: 'kubelet', to: 'runtime', label: 'CRI calls' },
      { id: 'runtime-kubelet', from: 'runtime', to: 'kubelet', label: 'container status' },
      { id: 'kubelet-api', from: 'kubelet', to: 'api', label: 'Pod status update' },
    ],
    codeSamples: [
      { id: 'kubectl', label: '提交声明', language: 'bash', code: 'kubectl apply -f deployment.yaml\nkubectl get deployment,pods -w\nkubectl describe pod <pod-name>' },
      { id: 'reconcile', label: '控制器协调', language: 'text', code: 'watch desired state\ncompare desired vs actual\ncreate / update dependent objects\nrepeat until converged' },
      { id: 'scheduler', label: '调度绑定', language: 'text', code: 'Pod has no assigned node\n→ Filter candidate Nodes\n→ Score feasible Nodes\n→ Bind Pod through API Server' },
      { id: 'cri', label: 'kubelet → CRI', language: 'text', code: 'PullImage(image)\nCreateContainer(config)\nStartContainer(containerID)\n→ kubelet updates Pod status' },
    ],
    steps: [
      { title: '客户端发送 API 请求', actor: 'kubectl → kube-apiserver', detail: '客户端通过 Kubernetes API 提交声明式对象。API Server 负责认证、鉴权、准入、校验和对象读写。', note: '组件都通过 API Server 读写集群状态；etcd 不作为普通客户端 API。', code: 'kubectl apply -f deployment.yaml\n→ HTTPS Kubernetes API', sampleId: 'kubectl', edges: ['request-api', 'api-etcd'], active: ['user', 'api'] },
      { title: '对象状态持久化', actor: 'kube-apiserver ↔ etcd', detail: '通过校验的对象状态被持久化到 etcd。API Server 对客户端返回结果，其他组件通过 watch 感知变化。', note: 'etcd 保存集群持久化状态，不负责调度和容器管理。', code: 'API Server storage layer\n→ etcd write / watch event', sampleId: 'kubectl', edges: ['api-etcd', 'etcd-api'], active: ['api', 'etcd'] },
      { title: '控制器观察并协调', actor: 'Controller Manager', detail: '控制器持续观察期望状态与实际状态之间的差异，再经 API Server 创建或更新依赖对象。', note: '多个 controller 并行 reconcile；不保证某个内部回调精确先后。', code: 'desired state ≠ actual state\n→ reconcile\n→ create/update dependent resources', sampleId: 'reconcile', edges: ['api-controller', 'controller-api'], active: ['etcd', 'api', 'controller'] },
      { title: 'Scheduler 绑定未调度 Pod', actor: 'kube-scheduler', detail: 'Scheduler watch 未绑定节点的 Pod，按过滤和打分策略选择节点，再通过 API Server 写入绑定结果。', note: 'Scheduler 不直接调用 kubelet 或 containerd。', code: 'Pod without nodeName\n→ Filter → Score\n→ bind Pod to Node', sampleId: 'scheduler', edges: ['api-scheduler', 'scheduler-api'], active: ['api', 'scheduler'] },
      { title: '节点 kubelet 落实 Pod', actor: 'kubelet → CRI Runtime', detail: '节点 kubelet 通过 API/watch 得知 Pod 已分配本节点，将期望容器状态交给容器运行时执行。', note: '实际 CRI 调用经过 kubelet 与运行时接口。', code: 'kubelet → CRI\nPullImage / CreateContainer / StartContainer', sampleId: 'cri', edges: ['api-kubelet', 'kubelet-runtime'], active: ['scheduler', 'api', 'kubelet', 'runtime'] },
      { title: '状态回报并继续收敛', actor: 'kubelet → kube-apiserver', detail: 'kubelet 更新 Pod 与容器状态；控制器和其他组件继续观察状态，直到系统接近声明的期望状态。', note: '状态变化是异步的，短暂不一致和重试属于控制器模型的一部分。', code: 'Pod.status.conditions\ncontainerStatuses\n→ API Server → etcd', sampleId: 'cri', edges: ['runtime-kubelet', 'kubelet-api', 'api-etcd'], active: ['runtime', 'kubelet', 'api', 'etcd'] },
    ],
    faults: [],
  },
  {
    id: 'container', title: '容器生命周期', subtitle: '从创建进程到优雅退出的信号与状态', icon: Container, color: 'amber',
    nodes: [
      { id: 'pod', label: 'Pod Sandbox', sub: '网络 / 命名空间', icon: Box, group: 'node' },
      { id: 'runtime', label: '容器运行时', sub: 'CRI Create / Start', icon: Container, group: 'node' },
      { id: 'container', label: 'Go 容器', sub: 'PID 1 · :8080', icon: Activity, group: 'node' },
      { id: 'probe', label: 'kubelet 探针', sub: 'startup / ready / live', icon: ShieldCheck },
      { id: 'service', label: 'Service 流量', sub: '仅 Ready 后端', icon: Network },
    ],
    edges: [
      { id: 'sandbox-cri', from: 'pod', to: 'runtime', label: 'RunPodSandbox' },
      { id: 'create-container', from: 'runtime', to: 'container', label: 'Create / Start' },
      { id: 'probe-container', from: 'probe', to: 'container', label: 'health checks' },
      { id: 'ready-service', from: 'probe', to: 'service', label: 'Ready endpoints' },
      { id: 'signal-runtime', from: 'runtime', to: 'container', label: 'SIGTERM' },
      { id: 'shutdown-runtime', from: 'container', to: 'runtime', label: 'exit / timeout' },
    ],
    codeSamples: [
      { id: 'go-shutdown', label: 'Go Shutdown', language: 'go', code: 'ctx, stop := signal.NotifyContext(\n  context.Background(), syscall.SIGTERM,\n)\ndefer stop()\n<-ctx.Done()\n\nshutdownCtx, cancel := context.WithTimeout(\n  context.Background(), 25*time.Second,\n)\ndefer cancel()\n_ = server.Shutdown(shutdownCtx)' },
      { id: 'probes', label: '探针配置', language: 'yaml', code: 'startupProbe:\n  httpGet: { path: /healthz, port: 8080 }\n  failureThreshold: 30\n  periodSeconds: 2\nreadinessProbe:\n  httpGet: { path: /readyz, port: 8080 }\nlivenessProbe:\n  httpGet: { path: /healthz, port: 8080 }' },
      { id: 'termination', label: '终止预算', language: 'yaml', code: 'terminationGracePeriodSeconds: 40\ncontainers:\n  - name: app\n    lifecycle:\n      preStop:\n        exec:\n          command: ["/bin/sh", "-c", "sleep 5"]' },
    ],
    steps: [
      { title: '创建 Pod Sandbox', actor: 'kubelet → Runtime', detail: '运行时为 Pod 建立共享网络等隔离环境，再准备 Pod 中的容器。', note: '一个 Pod 可包含多个共享网络命名空间的容器。', code: 'RunPodSandbox(PodConfig)\n→ sandbox ID', sampleId: 'go-shutdown', edges: ['sandbox-cri'], active: ['pod', 'runtime'] },
      { title: '创建并启动容器', actor: 'kubelet → Runtime', detail: '运行时准备 rootfs、挂载卷、设置环境变量和安全上下文，然后启动容器入口进程。', note: '推荐 exec 形式入口，使应用进程能直接接收停止信号。', code: 'CreateContainer(config)\nStartContainer(containerID)\nPID 1: /app/server', sampleId: 'go-shutdown', edges: ['create-container'], active: ['runtime', 'container'] },
      { title: 'Startup 探针保护启动期', actor: 'kubelet', detail: '配置 startupProbe 后，在启动探针成功前，kubelet 暂停执行 readiness 和 liveness探针。', note: '避免慢启动应用在启动过程中被 liveness 过早重启。', code: 'startupProbe: /healthz\nperiodSeconds: 2\nfailureThreshold: 30', sampleId: 'probes', edges: ['probe-container'], active: ['container', 'probe'] },
      { title: 'Readiness 决定是否接流量', actor: 'kubelet → EndpointSlice', detail: 'readiness 成功代表容器准备好接流量。失败会将 Pod 标记为不可就绪，不会因此单独重启容器。', note: 'readiness 和 liveness 解决不同问题，不应使用同一个粗糙判断替代。', code: 'readinessProbe: /readyz\nReady = false → 不接新流量', sampleId: 'probes', edges: ['probe-container', 'ready-service'], active: ['probe', 'container', 'service'] },
      { title: 'Liveness 失败可触发重启', actor: 'kubelet', detail: '存活探针持续失败达到阈值后，kubelet 根据重启策略终止并重启容器。', note: '把短暂下游故障直接写进 liveness 可能造成重启风暴。', code: 'livenessProbe failure\n→ terminate container\n→ restartPolicy 决定后续动作', sampleId: 'probes', edges: ['probe-container'], active: ['probe', 'container'] },
      { title: '终止钩子与 SIGTERM', actor: 'kubelet → Runtime → PID 1', detail: 'Pod 被终止时 kubelet 可先执行 preStop，然后要求运行时向容器主进程发送停止信号。', note: 'preStop 时间包含在 terminationGracePeriodSeconds 总预算内。', code: 'preStop hook\n→ SIGTERM to PID 1\n→ app stops accepting requests', sampleId: 'termination', edges: ['signal-runtime'], active: ['probe', 'container', 'runtime'] },
      { title: '优雅结束或 SIGKILL', actor: '应用 → kubelet', detail: '应用完成在途请求并退出；若宽限期耗尽仍未退出，运行时会强制终止进程。', note: '应用关闭超时应小于 Pod 总宽限期并留出余量。', code: 'server.Shutdown(ctx)\nexit 0 → terminated\ntimeout → SIGKILL (exit 137)', sampleId: 'go-shutdown', edges: ['shutdown-runtime'], active: ['container', 'runtime'] },
    ],
    faults: [
      { id: 'probe', name: '探针失败', description: 'readiness 只摘流；liveness 持续失败会触发容器重启。', at: 3, steps: [
        { title: '区分 Readiness 与 Liveness', actor: 'kubelet', detail: 'readiness 失败时流量后端移除；liveness 失败达到阈值时容器重启。先确认失败的是哪种探针。', note: '查看事件与重启次数，避免把摘流误判为进程重启。', code: 'kubectl describe pod <pod>\nkubectl get pod -w\nkubectl logs <pod> --previous', active: ['probe', 'container', 'service'], fault: 'Probe failed' },
        { title: '修复探针语义与阈值', actor: '开发者 / 运维', detail: '确认探针路径、端口与应用状态语义；慢启动配置 startupProbe；readiness 表达接流能力；liveness 只检测进程是否失去自愈能力。', note: '调整 period、timeout、failureThreshold 前应基于启动时间与故障恢复目标。', code: 'startupProbe: /healthz\nreadinessProbe: /readyz\nlivenessProbe: /healthz', active: ['container', 'probe'] },
      ] },
      { id: 'shutdown', name: '优雅退出超时', description: '应用没有在宽限期内完成关闭，kubelet 最终强制结束容器。', at: 6, steps: [
        { title: '应用没有及时退出', actor: 'kubelet / Runtime', detail: 'SIGTERM 已发送，但进程仍在处理长请求或没有处理信号，宽限期逐渐耗尽。', note: '检查 PID 1、preStop 耗时、应用 Shutdown timeout 和最后日志。', code: 'kubectl get pod <pod> -o yaml\nterminationGracePeriodSeconds: 30\ncontainer exit code: 137', active: ['container', 'runtime'], fault: 'Grace period expiring' },
        { title: '超时后强制终止', actor: 'Runtime', detail: '宽限期耗尽，容器运行时发送 SIGKILL，进程无法继续清理缓冲区或处理请求。', note: '给应用关闭时限留出 preStop 和传播余量，避免预算贴边。', code: 'preStop: 5s\napp shutdown: 20s\nterminationGracePeriodSeconds: 40', active: ['runtime', 'container'], fault: 'SIGKILL · exit 137' },
      ] },
    ],
  },
  {
    id: 'pod', title: 'Pod 生命周期', subtitle: '理解 Pod 阶段、容器状态与重启边界', icon: Box, color: 'green',
    nodes: [
      { id: 'api', label: 'API Server', sub: 'Pod 对象已创建', icon: Globe2, group: 'control' },
      { id: 'scheduler', label: 'Scheduler', sub: '选择节点', icon: Cpu, group: 'control' },
      { id: 'kubelet', label: 'kubelet', sub: '管理本机 Pod', icon: Server, group: 'node' },
      { id: 'pod', label: 'Pod', sub: '生命周期阶段', icon: Box, group: 'node' },
      { id: 'container', label: '容器', sub: '可独立重启', icon: Container, group: 'node' },
      { id: 'service', label: 'Service', sub: '选择 Ready Pod', icon: Network },
    ],
    edges: [
      { id: 'create-pod', from: 'api', to: 'pod', label: 'persist Pod' },
      { id: 'schedule-pod', from: 'scheduler', to: 'api', label: 'bind Node' },
      { id: 'assign-kubelet', from: 'api', to: 'kubelet', label: 'watch assigned Pod' },
      { id: 'kubelet-pod', from: 'kubelet', to: 'pod', label: 'manage lifecycle' },
      { id: 'pod-container', from: 'pod', to: 'container', label: 'contains / restarts' },
      { id: 'pod-ready-service', from: 'pod', to: 'service', label: 'Ready endpoint' },
      { id: 'status-api', from: 'kubelet', to: 'api', label: 'status update' },
    ],
    codeSamples: [
      { id: 'pod-spec', label: 'Pod Spec', language: 'yaml', code: 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: orders\nspec:\n  restartPolicy: Always\n  containers:\n    - name: app\n      image: registry.example.com/orders:v1.2.0\n      readinessProbe:\n        httpGet: { path: /readyz, port: 8080 }' },
      { id: 'status', label: '状态检查', language: 'bash', code: 'kubectl get pod -w\nkubectl describe pod <pod>\nkubectl get pod <pod> -o jsonpath=\'{.status.phase} {.status.containerStatuses[*].restartCount}\'' },
    ],
    steps: [
      { title: 'Pod 对象创建', actor: 'API Server', detail: 'Pod 对象被接受并持久化；此时 Pod 可能还未分配节点，状态通常处于 Pending。', note: 'Pod 是调度和生命周期的最小单元，但常由 Deployment 等控制器管理。', code: 'Pod object created\n.spec.containers = [...]\n.status.phase = Pending', sampleId: 'pod-spec', edges: ['create-pod'], active: ['api', 'pod'] },
      { title: '等待调度和资源', actor: 'Scheduler', detail: 'Scheduler 尝试为 Pod 绑定节点；PVC、资源不足或调度约束可能让它继续 Pending。', note: 'Pod phase 不是所有容器细节的完整状态机。', code: 'PodScheduled = False\nReason: Unschedulable', sampleId: 'status', edges: ['schedule-pod'], active: ['scheduler', 'api', 'pod'] },
      { title: '节点启动容器', actor: 'kubelet', detail: '节点 kubelet 创建 sandbox 和容器；Pod 可能处于 ContainerCreating，容器状态由 waiting 变为 running。', note: 'ContainerCreating 是 kubectl 展示的容器等待原因，不是 Pod phase。', code: 'containerState: Waiting\nreason: ContainerCreating\n→ Running', sampleId: 'pod-spec', edges: ['assign-kubelet', 'kubelet-pod', 'pod-container'], active: ['scheduler', 'kubelet', 'container', 'pod'] },
      { title: 'Pod 进入 Running', actor: 'kubelet', detail: '至少一个主容器已运行或正在启动时，Pod phase 可为 Running；是否接流量还要看 Ready condition。', note: 'Running 不等于 Ready。', code: 'phase: Running\ncondition Ready: True / False', sampleId: 'pod-spec', edges: ['kubelet-pod', 'pod-ready-service'], active: ['kubelet', 'pod', 'container'] },
      { title: '容器退出与重启策略', actor: 'kubelet', detail: '容器异常退出时，restartPolicy 决定 kubelet 是否重启容器。Pod 对象通常仍是同一个，容器会有新的重启计数。', note: 'Deployment 的 Pod 模板通常使用 Always；Job 常使用 OnFailure 或 Never。', code: 'restartPolicy: Always\ncontainer restartCount: +1', sampleId: 'pod-spec', edges: ['pod-container'], active: ['kubelet', 'pod', 'container'] },
      { title: '正常完成、失败或终止', actor: 'kubelet / Controller', detail: '一次性任务可进入 Succeeded 或 Failed；被删除时进入 Terminating，经过优雅终止后对象最终移除。', note: 'Deployment 的控制器可能创建替代 Pod；新旧 Pod 是不同对象和 UID。', code: 'Succeeded / Failed\nTerminating → deletion\nController may create replacement Pod', sampleId: 'status', edges: ['kubelet-pod', 'status-api'], active: ['kubelet', 'pod', 'container', 'api'] },
    ],
    faults: [],
  },
];

function App() {
  const [scenarioId, setScenarioId] = useState('deploy');
  const scenario = useMemo(() => scenarios.find((item) => item.id === scenarioId)!, [scenarioId]);
  const [stepIndex, setStepIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [faultId, setFaultId] = useState<string | null>(null);
  const [activeCodeId, setActiveCodeId] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<'map' | 'learn'>('map');
  const fault = scenario.faults.find((item) => item.id === faultId);
  const steps = fault ? fault.steps : scenario.steps;
  const step = steps[Math.min(stepIndex, steps.length - 1)];

  useEffect(() => {
    setStepIndex(0);
    setPlaying(false);
    setFaultId(null);
    setActiveCodeId(null);
  }, [scenarioId]);

  useEffect(() => {
    setActiveCodeId(null);
  }, [stepIndex, faultId]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setStepIndex((current) => {
        if (current >= steps.length - 1) {
          setPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, 2400 / speed);
    return () => window.clearInterval(timer);
  }, [playing, speed, steps.length]);

  function selectFault(id: string) {
    setFaultId(id);
    setStepIndex(0);
    setPlaying(false);
  }
  function clearFault() {
    setFaultId(null);
    setStepIndex(0);
    setPlaying(false);
  }
  function selectScenario(id: string) {
    setScenarioId(id);
    setMobileTab('map');
  }
  function jumpToNode(nodeId: string) {
    const matchingSteps = steps.map((item, index) => item.active?.includes(nodeId) ? index : -1).filter((index) => index >= 0);
    const target = matchingSteps.find((index) => index >= stepIndex) ?? matchingSteps[0];
    if (target !== undefined) {
      setStepIndex(target);
      setPlaying(false);
      setMobileTab('learn');
    }
  }
  function next() { setStepIndex((value) => Math.min(value + 1, steps.length - 1)); }
  function previous() { setStepIndex((value) => Math.max(value - 1, 0)); }

  return (
    <div className={`app-shell theme-${scenario.color}`}>
      <header className="topbar">
        <a className="brand" href="/" aria-label="返回博客首页"><span className="brand-mark"><Layers3 size={18} /></span><span>WINLEE<span className="brand-muted">/LAB</span></span></a>
        <div className="topbar-center"><span className="live-dot" /> INTERACTIVE KUBERNETES LEARNING</div>
        <a className="back-blog" href="/">返回博客 <ArrowRight size={14} /></a>
      </header>

      <main className="workspace">
        <aside className="sidebar">
          <div className="sidebar-kicker">学习路径 <span>01 — 04</span></div>
          <div className="scenario-list">
            {scenarios.map((item, index) => {
              const Icon = item.icon;
              return <button key={item.id} className={`scenario-item ${item.id === scenarioId ? 'selected' : ''}`} onClick={() => selectScenario(item.id)}>
                <span className="scenario-number">0{index + 1}</span><span className="scenario-icon"><Icon size={17} /></span>
                <span className="scenario-copy"><strong>{item.title}</strong><small>{item.subtitle}</small></span>
                <ArrowRight className="scenario-arrow" size={14} />
              </button>;
            })}
          </div>
          <div className="sidebar-bottom"><span className="status-ring"><Check size={12} /></span><span>本地交互演示</span><span className="version-label">K8S / CORE</span></div>
        </aside>

        <section className="main-panel">
          <div className="page-heading">
            <div><div className="eyebrow"><span className="eyebrow-line" /> LEARNING MODULE <span className="eyebrow-index">/{String(scenarios.findIndex((s) => s.id === scenarioId) + 1).padStart(2, '0')}</span></div>
              <h1>{scenario.title}</h1><p>{scenario.subtitle}</p></div>
            <div className="heading-badge"><Activity size={14} /> SIMULATION <span>READY</span></div>
          </div>

          <div className="mobile-tabs"><button className={mobileTab === 'map' ? 'active' : ''} onClick={() => setMobileTab('map')}>流程画布</button><button className={mobileTab === 'learn' ? 'active' : ''} onClick={() => setMobileTab('learn')}>步骤讲解</button></div>

          <section className="step-strip" aria-label="当前流程步骤">
            <div className="step-strip-main">
              <div className="step-strip-copy">
                <div className="step-strip-meta"><span className={`step-state ${step.fault ? 'fault-state' : ''}`}><i />{step.fault ? '故障演练' : '当前步骤'}</span><span className="step-counter"><strong>{String(stepIndex + 1).padStart(2, '0')}</strong> / {String(steps.length).padStart(2, '0')}</span></div>
                <h2>{step.title}</h2>
                <div className="actor-label"><span>执行方</span>{step.actor}</div>
                <p>{step.detail}</p>
                <div className="step-strip-insight"><CircleAlert size={16} /><span><strong>学习要点</strong>{step.note}</span></div>
              </div>
              <div className="step-strip-actions">
                <button className="step-action secondary" onClick={previous} disabled={stepIndex === 0}><ArrowLeft size={17} /> 上一步</button>
                <button className="step-action primary" onClick={() => { if (stepIndex === steps.length - 1 && !playing) setStepIndex(0); setPlaying(!playing); }} aria-label={playing ? '暂停流程' : '播放流程'}>{playing ? <Pause size={17} /> : <Play size={17} fill="currentColor" />}{playing ? '暂停' : '播放'}</button>
                <button className="step-action secondary" onClick={next} disabled={stepIndex >= steps.length - 1}>下一步 <ArrowRight size={17} /></button>
                <button className="step-action restart" onClick={() => { setStepIndex(0); setPlaying(false); }} aria-label="从头开始"><RotateCcw size={16} /><span>重播</span></button>
              </div>
            </div>
            <div className="step-strip-progress">
              <div className="step-progress-track"><span style={{ width: `${steps.length > 1 ? stepIndex / (steps.length - 1) * 100 : 0}%` }} /></div>
              <div className="step-progress-points">{steps.map((item, index) => <button key={`${index}-${item.title}`} className={`${index < stepIndex ? 'done' : ''} ${index === stepIndex ? 'current' : ''} ${item.fault ? 'fault-point' : ''}`} onClick={() => { setStepIndex(index); setPlaying(false); }} aria-label={`跳到第 ${index + 1} 步：${item.title}`} title={item.title}><i /><span>{String(index + 1).padStart(2, '0')}</span></button>)}</div>
              <div className="step-strip-footer"><span>{playing ? `自动播放 · ${speed}×` : '点击步骤节点可直接跳转'}</span><div className="speed-row"><span>速度</span>{[0.75, 1, 1.5].map((value) => <button key={value} className={speed === value ? 'speed-selected' : ''} onClick={() => setSpeed(value)}>{value}×</button>)}</div></div>
            </div>
          </section>

          <div className={`content-grid mobile-${mobileTab}`}>
            <div className="visual-column">
              <div className="canvas-card">
                <div className="canvas-toolbar"><div className="canvas-title"><span className="tiny-grid"><GitBranch size={15} /></span><span>流程拓扑</span><span className="canvas-divider">·</span><span>{fault ? '故障模拟' : '组件调用顺序'}</span></div><div className="canvas-legend"><span><i className="legend-dot control-dot" />控制面</span><span><i className="legend-dot node-dot" />节点 / 工作负载</span></div></div>
                <FlowCanvas scenario={scenario} step={step} onNodeClick={jumpToNode} />
                <div className="canvas-footer"><span><span className="pulse-dot" /> 当前高亮：{step.actor}</span><span>{String(stepIndex + 1).padStart(2, '0')} / {String(steps.length).padStart(2, '0')}</span></div>
              </div>
            </div>

            <aside className="learning-column">
              <div className="code-panel-heading"><div><span className="code-heading-icon"><Code2 size={17} /></span><div><strong>对应代码示例</strong><small>随当前流程步骤切换，可选择专题文件</small></div></div><span className="code-panel-step">STEP {String(stepIndex + 1).padStart(2, '0')}</span></div>
                <CodeExamples scenario={scenario} step={step} activeCodeId={activeCodeId} onSelect={setActiveCodeId} />

              {scenario.faults.length > 0 && <div className="fault-card"><div className="fault-head"><div><span className="fault-kicker"><CircleAlert size={13} /> INTERACTIVE LAB</span><strong>故障注入</strong></div><span className="fault-count">{scenario.faults.length} CASES</span></div><p>选择一个场景，观察故障如何改变流程状态。</p><div className="fault-options">{scenario.faults.map((item) => <button key={item.id} className={`fault-option ${faultId === item.id ? 'fault-selected' : ''}`} onClick={() => faultId === item.id ? clearFault() : selectFault(item.id)}><span className="fault-option-icon"><CircleAlert size={14} /></span><span><strong>{item.name}</strong><small>{item.description}</small></span><ChevronDown size={14} /></button>)}</div>{fault && <button className="clear-fault" onClick={clearFault}><X size={13} /> 返回正常流程</button>}</div>}

              <div className="concept-card"><div className="concept-head"><span className="concept-icon"><Database size={16} /></span><strong>本流程涉及组件</strong><span>{scenario.nodes.length} 个</span></div><div className="concept-chips">{scenario.nodes.map((node) => <button key={node.id} onClick={() => jumpToNode(node.id)}>{node.label}</button>)}</div></div>
            </aside>
          </div>
          <footer className="page-footer"><span>Kubernetes 是声明式系统：控制器持续比较期望状态与实际状态，并通过 API 协调收敛。</span><a href="https://kubernetes.io/docs/concepts/overview/" target="_blank" rel="noreferrer">官方概念文档 <ArrowRight size={12} /></a></footer>
        </section>
      </main>
    </div>
  );
}

function CodeExamples({ scenario, step, activeCodeId, onSelect }: { scenario: Scenario; step: Step; activeCodeId: string | null; onSelect: (id: string) => void }) {
  const [copied, setCopied] = useState(false);
  const stepSample: CodeSample[] = step.code ? [{
    id: '__step',
    label: '当前步骤',
    language: step.code.includes('apiVersion:') || step.code.includes('readinessProbe:') ? 'yaml' : step.code.includes('kubectl ') ? 'bash' : 'text',
    code: step.code,
  }] : [];
  const samples = [...stepSample, ...scenario.codeSamples];
  const selectedId = activeCodeId ?? step.sampleId ?? stepSample[0]?.id ?? samples[0]?.id;
  const selected = samples.find((sample) => sample.id === selectedId) ?? samples[0];

  useEffect(() => {
    setCopied(false);
  }, [selected?.id, selected?.code]);

  if (!selected) return null;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(selected.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      setCopied(false);
    }
  }

  return <section className="code-examples-card" aria-label="对应代码示例">
    <div className="code-examples-heading"><div><span className="code-heading-icon"><Code2 size={14} /></span><div><strong>对应代码示例</strong><small>随流程步骤同步切换</small></div></div><span className="code-heading-tag">{selected.language.toUpperCase()}</span></div>
    <div className="code-tabs" role="tablist" aria-label="选择代码示例">
      {samples.map((sample) => <button key={sample.id} role="tab" aria-selected={selected.id === sample.id} className={selected.id === sample.id ? 'code-tab active' : 'code-tab'} onClick={() => onSelect(sample.id)}>{sample.label}</button>)}
    </div>
    <div className="code-example-body"><div className="code-example-toolbar"><span><i /> {selected.language}</span><button onClick={copyCode} aria-label="复制代码">{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? '已复制' : '复制'}</button></div><pre><code>{selected.code}</code></pre></div>
  </section>;
}

function FlowCanvas({ scenario, step, onNodeClick }: { scenario: Scenario; step: Step; onNodeClick: (nodeId: string) => void }) {
  const positions = scenario.nodes.length >= 8
    ? scenario.nodes.map((_, i) => ({ x: [16, 50, 84][i % 3], y: [18, 50, 82][Math.floor(i / 3)] }))
    : scenario.nodes.length === 7
      ? scenario.nodes.map((_, i) => ({ x: [16, 50, 84, 16, 50, 84, 50][i], y: [22, 22, 22, 62, 62, 62, 84][i] }))
      : scenario.nodes.length === 6
        ? scenario.nodes.map((_, i) => ({ x: [17, 50, 83][i % 3], y: i < 3 ? 32 : 70 }))
        : scenario.nodes.length === 5
          ? scenario.nodes.map((_, i) => ({ x: [17, 50, 83, 33, 67][i], y: i < 3 ? 34 : 70 }))
          : scenario.nodes.map((_, i) => ({ x: 50, y: 30 + i * (40 / Math.max(1, scenario.nodes.length - 1)) }));
  const activeNodes = step.active ?? [];
  const activeEdges = step.edges ?? [];
  const markerId = `arrow-${scenario.id}`;
  const edgeGeometry = (edge: FlowEdge, index: number) => {
    const from = positions[scenario.nodes.findIndex((node) => node.id === edge.from)];
    const to = positions[scenario.nodes.findIndex((node) => node.id === edge.to)];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.max(1, Math.hypot(dx, dy));
    const bend = index % 2 === 0 ? 2.5 : -2.5;
    const cx = (from.x + to.x) / 2 - (dy / length) * bend;
    const cy = (from.y + to.y) / 2 + (dx / length) * bend;
    const labelX = (from.x + 2 * cx + to.x) / 4;
    const labelY = (from.y + 2 * cy + to.y) / 4 - 1.5;
    return { from, to, path: `M ${from.x} ${from.y} Q ${cx} ${cy} ${to.x} ${to.y}`, labelX, labelY };
  };

  return <div className="flow-canvas"><div className="canvas-grid" /><div className="canvas-glow" />
    <div className="zone-label control-zone"><span /> CONTROL PLANE</div><div className="zone-label node-zone"><span /> WORKER NODE</div>
    <svg className="flow-lines" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`${scenario.title}拓扑流程图`}>
      <defs>
        <marker id={`${markerId}-muted`} markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L5,2.5 L0,5 z" fill="#52677d" /></marker>
        <marker id={markerId} markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L5,2.5 L0,5 z" fill="var(--accent)" /></marker>
      </defs>
      {scenario.edges.map((edge, index) => {
        const geometry = edgeGeometry(edge, index);
        const isActive = activeEdges.includes(edge.id);
        return <g key={edge.id} className={isActive ? 'topology-edge-group active' : 'topology-edge-group'}>
          <path d={geometry.path} className="topology-edge" markerEnd={`url(#${isActive ? markerId : `${markerId}-muted`})`} />
          {isActive && <><text x={geometry.labelX} y={geometry.labelY} className="edge-label">{edge.label}</text><circle r="1.05" className="edge-particle"><animateMotion dur="1.7s" repeatCount="indefinite" path={geometry.path} /></circle></>}
        </g>;
      })}
    </svg>
    {scenario.nodes.map((node, index) => { const Icon = node.icon; const isActive = activeNodes.includes(node.id); return <button key={`${node.id}-${index}`} type="button" className={`flow-node ${node.group ?? ''} ${isActive ? 'node-active' : ''}`} style={{ left: `${positions[index].x}%`, top: `${positions[index].y}%`, '--node-index': index } as React.CSSProperties} onClick={() => onNodeClick(node.id)} aria-label={`${node.label}：跳转到相关步骤`} title="点击查看相关步骤"><span className="node-status"><i /></span><span className="node-icon"><Icon size={19} /></span><strong>{node.label}</strong><small>{node.sub}</small>{isActive && <span className="node-pulse" />}</button>; })}
    <div className="canvas-watermark">DIRECTED TOPOLOGY / {scenario.edges.length} EDGES</div>
  </div>;
}

export default App;
