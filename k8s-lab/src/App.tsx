import { useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowLeft, ArrowRight, Box, Check, ChevronDown,
  CircleAlert, Cloud, Code2, Container, Cpu, Database, GitBranch,
  Globe2, Layers3, Network, Pause, Play, RotateCcw, Server, ShieldCheck,
  Sparkles, Terminal, X,
} from 'lucide-react';

type Step = {
  title: string;
  actor: string;
  detail: string;
  note: string;
  code?: string;
  active?: string[];
  fault?: string;
};
type Scenario = {
  id: string;
  title: string;
  subtitle: string;
  icon: typeof Box;
  color: string;
  nodes: { id: string; label: string; sub: string; icon: typeof Box; group?: string }[];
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
    steps: [
      { title: '构建并推送镜像', actor: '开发者 / CI', detail: 'Go 源码编译成静态二进制，打包为镜像并推送到集群可访问的仓库。推荐固定版本或 digest，不用 latest。', note: '镜像推送在集群外完成；Kubernetes 后续只负责拉取和运行镜像。', code: 'CGO_ENABLED=0 GOOS=linux go build -o server .\ndocker build -t registry.example.com/orders:v1.2.0 .\ndocker push registry.example.com/orders:v1.2.0', active: ['dev'] },
      { title: '提交 Deployment', actor: 'kubectl → API Server', detail: 'kubectl 将 Deployment 对象发送到 API Server。API Server 校验请求并将期望状态持久化到 etcd。', note: 'API Server 是控制面入口；kubectl 不会直接调用 Scheduler 或 kubelet。', code: 'kubectl apply -f deployment.yaml\n\nreplicas: 3\nimage: registry.example.com/orders:v1.2.0', active: ['dev', 'api'] },
      { title: '控制器创建 ReplicaSet 和 Pod', actor: 'Deployment Controller', detail: 'Deployment Controller 观察到期望状态变化，通过 API Server 创建或更新 ReplicaSet；ReplicaSet 再保证 Pod 副本数。', note: 'Controller 是异步 reconcile 循环，不是 API Server 内的同步函数调用。', code: 'Deployment desired replicas: 3\nReplicaSet → create 3 Pods', active: ['api', 'controller'] },
      { title: 'Scheduler 选择节点', actor: 'kube-scheduler', detail: 'Scheduler 观察到未绑定节点的 Pod，过滤不满足资源与约束的节点，为候选节点打分并完成绑定。', note: '调度只做节点选择与绑定，容器尚未启动。', code: 'Filter → Score → Bind\nrequests.cpu: 250m\nrequests.memory: 256Mi', active: ['api', 'scheduler'] },
      { title: 'kubelet 拉取镜像并创建容器', actor: '节点 kubelet → CRI runtime', detail: '目标节点 kubelet 观察到绑定给本节点的 Pod，调用容器运行时接口，拉取镜像、创建并启动容器。', note: '镜像拉取由节点运行时执行；私有仓库需要 imagePullSecrets。', code: 'kubelet watches assigned Pod\nCRI: PullImage → CreateContainer → StartContainer', active: ['scheduler', 'kubelet', 'runtime'] },
      { title: '探针通过，Pod 变为 Ready', actor: 'kubelet → API Server', detail: '启动探针保护慢启动应用；存活探针决定是否重启；就绪探针通过后，Pod 才进入 Service 可用后端。', note: 'readiness 失败会摘流，不会单独触发重启。', code: 'startupProbe: /healthz\nreadinessProbe: /readyz\nlivenessProbe: /healthz', active: ['kubelet', 'pod', 'api'] },
      { title: 'Service 将请求转发到 Pod', actor: 'Service / EndpointSlice', detail: 'Service selector 匹配 Pod 标签。EndpointSlice 维护可用 Pod 地址；集群网络实现将流量送到 Ready 后端。', note: 'Ingress 可再提供域名和七层路由；本步骤聚焦集群 Service 到 Pod。', code: 'Service selector: app=orders\nport 80 → targetPort 8080', active: ['pod', 'service', 'user'] },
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
    steps: [
      { title: '客户端发送 API 请求', actor: 'kubectl → kube-apiserver', detail: '客户端通过 Kubernetes API 提交声明式对象。API Server 负责认证、鉴权、准入、校验和对象读写。', note: '组件都通过 API Server 读写集群状态；etcd 不作为普通客户端 API。', code: 'kubectl apply -f deployment.yaml\n→ HTTPS Kubernetes API', active: ['user', 'api'] },
      { title: '对象状态持久化', actor: 'kube-apiserver ↔ etcd', detail: '通过校验的对象状态被持久化到 etcd。API Server 对客户端返回结果，其他组件通过 watch 感知变化。', note: 'etcd 保存集群持久化状态，不负责调度和容器管理。', code: 'API Server storage layer\n→ etcd write / watch event', active: ['api', 'etcd'] },
      { title: '控制器观察并协调', actor: 'Controller Manager', detail: '控制器持续观察期望状态与实际状态之间的差异，再经 API Server 创建或更新依赖对象。', note: '多个 controller 并行 reconcile；不保证某个内部回调精确先后。', code: 'desired state ≠ actual state\n→ reconcile\n→ create/update dependent resources', active: ['etcd', 'api', 'controller'] },
      { title: 'Scheduler 绑定未调度 Pod', actor: 'kube-scheduler', detail: 'Scheduler watch 未绑定节点的 Pod，按过滤和打分策略选择节点，再通过 API Server 写入绑定结果。', note: 'Scheduler 不直接调用 kubelet 或 containerd。', code: 'Pod without nodeName\n→ Filter → Score\n→ bind Pod to Node', active: ['api', 'scheduler'] },
      { title: '节点 kubelet 落实 Pod', actor: 'kubelet → CRI Runtime', detail: '节点 kubelet 通过 API/watch 得知 Pod 已分配本节点，将期望容器状态交给容器运行时执行。', note: '实际 CRI 调用经过 kubelet 与运行时接口。', code: 'kubelet → CRI\nPullImage / CreateContainer / StartContainer', active: ['scheduler', 'api', 'kubelet', 'runtime'] },
      { title: '状态回报并继续收敛', actor: 'kubelet → kube-apiserver', detail: 'kubelet 更新 Pod 与容器状态；控制器和其他组件继续观察状态，直到系统接近声明的期望状态。', note: '状态变化是异步的，短暂不一致和重试属于控制器模型的一部分。', code: 'Pod.status.conditions\ncontainerStatuses\n→ API Server → etcd', active: ['runtime', 'kubelet', 'api', 'etcd'] },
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
    steps: [
      { title: '创建 Pod Sandbox', actor: 'kubelet → Runtime', detail: '运行时为 Pod 建立共享网络等隔离环境，再准备 Pod 中的容器。', note: '一个 Pod 可包含多个共享网络命名空间的容器。', code: 'RunPodSandbox(PodConfig)\n→ sandbox ID', active: ['pod', 'runtime'] },
      { title: '创建并启动容器', actor: 'kubelet → Runtime', detail: '运行时准备 rootfs、挂载卷、设置环境变量和安全上下文，然后启动容器入口进程。', note: '推荐 exec 形式入口，使应用进程能直接接收停止信号。', code: 'CreateContainer(config)\nStartContainer(containerID)\nPID 1: /app/server', active: ['runtime', 'container'] },
      { title: 'Startup 探针保护启动期', actor: 'kubelet', detail: '配置 startupProbe 后，在启动探针成功前，kubelet 暂停执行 readiness 和 liveness 探针。', note: '避免慢启动应用在启动过程中被 liveness 过早重启。', code: 'startupProbe: /healthz\nperiodSeconds: 2\nfailureThreshold: 30', active: ['container', 'probe'] },
      { title: 'Readiness 决定是否接流量', actor: 'kubelet → EndpointSlice', detail: 'readiness 成功代表容器准备好接流量。失败会将 Pod 标记为不可就绪，不会因此单独重启容器。', note: 'readiness 和 liveness 解决不同问题，不应使用同一个粗糙判断替代。', code: 'readinessProbe: /readyz\nReady = false → 不接新流量', active: ['probe', 'container', 'service'] },
      { title: 'Liveness 失败可触发重启', actor: 'kubelet', detail: '存活探针持续失败达到阈值后，kubelet 根据重启策略终止并重启容器。', note: '把短暂下游故障直接写进 liveness 可能造成重启风暴。', code: 'livenessProbe failure\n→ terminate container\n→ restartPolicy 决定后续动作', active: ['probe', 'container'] },
      { title: '终止钩子与 SIGTERM', actor: 'kubelet → Runtime → PID 1', detail: 'Pod 被终止时 kubelet 可先执行 preStop，然后要求运行时向容器主进程发送停止信号。', note: 'preStop 时间包含在 terminationGracePeriodSeconds 总预算内。', code: 'preStop hook\n→ SIGTERM to PID 1\n→ app stops accepting requests', active: ['probe', 'container', 'runtime'] },
      { title: '优雅结束或 SIGKILL', actor: '应用 → kubelet', detail: '应用完成在途请求并退出；若宽限期耗尽仍未退出，运行时会强制终止进程。', note: '应用关闭超时应小于 Pod 总宽限期并留出余量。', code: 'server.Shutdown(ctx)\nexit 0 → terminated\ntimeout → SIGKILL (exit 137)', active: ['container', 'runtime'] },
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
    steps: [
      { title: 'Pod 对象创建', actor: 'API Server', detail: 'Pod 对象被接受并持久化；此时 Pod 可能还未分配节点，状态通常处于 Pending。', note: 'Pod 是调度和生命周期的最小单元，但常由 Deployment 等控制器管理。', code: 'Pod object created\n.spec.containers = [...]\n.status.phase = Pending', active: ['api', 'pod'] },
      { title: '等待调度和资源', actor: 'Scheduler', detail: 'Scheduler 尝试为 Pod 绑定节点；PVC、资源不足或调度约束可能让它继续 Pending。', note: 'Pod phase 不是所有容器细节的完整状态机。', code: 'PodScheduled = False\nReason: Unschedulable', active: ['scheduler', 'api', 'pod'] },
      { title: '节点启动容器', actor: 'kubelet', detail: '节点 kubelet 创建 sandbox 和容器；Pod 可能处于 ContainerCreating，容器状态由 waiting 变为 running。', note: 'ContainerCreating 是 kubectl 展示的容器等待原因，不是 Pod phase。', code: 'containerState: Waiting\nreason: ContainerCreating\n→ Running', active: ['scheduler', 'kubelet', 'container', 'pod'] },
      { title: 'Pod 进入 Running', actor: 'kubelet', detail: '至少一个主容器已运行或正在启动时，Pod phase 可为 Running；是否接流量还要看 Ready condition。', note: 'Running 不等于 Ready。', code: 'phase: Running\ncondition Ready: True / False', active: ['kubelet', 'pod', 'container'] },
      { title: '容器退出与重启策略', actor: 'kubelet', detail: '容器异常退出时，restartPolicy 决定 kubelet 是否重启容器。Pod 对象通常仍是同一个，容器会有新的重启计数。', note: 'Deployment 的 Pod 模板通常使用 Always；Job 常使用 OnFailure 或 Never。', code: 'restartPolicy: Always\ncontainer restartCount: +1', active: ['kubelet', 'pod', 'container'] },
      { title: '正常完成、失败或终止', actor: 'kubelet / Controller', detail: '一次性任务可进入 Succeeded 或 Failed；被删除时进入 Terminating，经过优雅终止后对象最终移除。', note: 'Deployment 的控制器可能创建替代 Pod；新旧 Pod 是不同对象和 UID。', code: 'Succeeded / Failed\nTerminating → deletion\nController may create replacement Pod', active: ['kubelet', 'pod', 'container', 'api'] },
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
  const [mobileTab, setMobileTab] = useState<'map' | 'learn'>('map');
  const fault = scenario.faults.find((item) => item.id === faultId);
  const steps = fault ? fault.steps : scenario.steps;
  const step = steps[Math.min(stepIndex, steps.length - 1)];

  useEffect(() => {
    setStepIndex(0);
    setPlaying(false);
    setFaultId(null);
  }, [scenarioId]);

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

          <div className={`content-grid mobile-${mobileTab}`}>
            <div className="visual-column">
              <div className="canvas-card">
                <div className="canvas-toolbar"><div className="canvas-title"><span className="tiny-grid"><GitBranch size={13} /></span> CONTROL FLOW <span className="canvas-divider">/</span> <span>{fault ? 'FAULT INJECTION' : 'LIVE TOPOLOGY'}</span></div><div className="canvas-legend"><span><i className="legend-dot control-dot" />控制面</span><span><i className="legend-dot node-dot" />工作节点</span></div></div>
                <FlowCanvas scenario={scenario} step={step} />
                <div className="canvas-footer"><span><span className="pulse-dot" /> ACTIVE ROUTE</span><span>{String(stepIndex + 1).padStart(2, '0')} / {String(steps.length).padStart(2, '0')} STEPS</span></div>
              </div>

              <div className="timeline-card">
                <div className="timeline-top"><div><span className="timeline-kicker">EXECUTION TIMELINE</span><strong>{fault ? fault.name : '流程进度'}</strong></div><div className="timeline-controls">
                  <button className="icon-button" onClick={previous} disabled={stepIndex === 0} aria-label="上一步"><ArrowLeft size={16} /></button>
                  <button className="play-button" onClick={() => { if (stepIndex === steps.length - 1 && !playing) setStepIndex(0); setPlaying(!playing); }} aria-label={playing ? '暂停' : '播放'}>{playing ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}</button>
                  <button className="icon-button" onClick={next} disabled={stepIndex >= steps.length - 1} aria-label="下一步"><ArrowRight size={16} /></button>
                  <button className="icon-button reset-button" onClick={() => { setStepIndex(0); setPlaying(false); }} aria-label="重播"><RotateCcw size={15} /></button>
                </div></div>
                <div className="timeline-track" role="slider" aria-label="流程步骤" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={stepIndex + 1}>
                  <div className="timeline-progress" style={{ width: `${steps.length > 1 ? stepIndex / (steps.length - 1) * 100 : 0}%` }} />
                  {steps.map((item, index) => <button key={`${index}-${item.title}`} className={`timeline-point ${index < stepIndex ? 'done' : ''} ${index === stepIndex ? 'current' : ''} ${item.fault ? 'fault-point' : ''}`} style={{ left: `${steps.length > 1 ? index / (steps.length - 1) * 100 : 0}%` }} onClick={() => { setStepIndex(index); setPlaying(false); }} aria-label={`第 ${index + 1} 步：${item.title}`}><span /></button>)}
                </div>
                <div className="timeline-labels"><span>START</span><span>{playing ? `播放速度 ${speed}×` : '点击节点跳转'}</span><span>COMPLETE</span></div>
                <div className="speed-row"><span>播放速度</span>{[0.75, 1, 1.5].map((value) => <button key={value} className={speed === value ? 'speed-selected' : ''} onClick={() => setSpeed(value)}>{value}×</button>)}</div>
              </div>
            </div>

            <aside className="learning-column">
              <div className="step-card"><div className="step-card-top"><div className="step-counter">STEP <strong>{String(stepIndex + 1).padStart(2, '0')}</strong><span>/{String(steps.length).padStart(2, '0')}</span></div><span className={`step-state ${step.fault ? 'fault-state' : ''}`}><i />{step.fault ? 'FAULT' : 'IN PROGRESS'}</span></div>
                <div className="step-heading"><div className="step-icon"><Sparkles size={17} /></div><div><h2>{step.title}</h2><div className="actor-label"><span>执行方</span>{step.actor}</div></div></div>
                <div className="step-divider" />
                <p className="step-detail">{step.detail}</p>
                <div className="insight-box"><span className="insight-icon"><CircleAlert size={15} /></span><p><strong>学习要点</strong>{step.note}</p></div>
                {step.code && <div className="code-card"><div className="code-card-head"><span><Code2 size={13} /> 关键配置 / 调用</span><span className="code-lang">YAML / SHELL</span></div><pre><code>{step.code}</code></pre></div>}
                <div className="step-nav"><button onClick={previous} disabled={stepIndex === 0}><ArrowLeft size={15} /> 上一步</button><button className="next-step" onClick={next} disabled={stepIndex === steps.length - 1}>下一步 <ArrowRight size={15} /></button></div>
              </div>

              {scenario.faults.length > 0 && <div className="fault-card"><div className="fault-head"><div><span className="fault-kicker"><CircleAlert size={13} /> INTERACTIVE LAB</span><strong>故障注入</strong></div><span className="fault-count">{scenario.faults.length} CASES</span></div><p>选择一个场景，观察故障如何改变流程状态。</p><div className="fault-options">{scenario.faults.map((item) => <button key={item.id} className={`fault-option ${faultId === item.id ? 'fault-selected' : ''}`} onClick={() => faultId === item.id ? clearFault() : selectFault(item.id)}><span className="fault-option-icon"><CircleAlert size={14} /></span><span><strong>{item.name}</strong><small>{item.description}</small></span><ChevronDown size={14} /></button>)}</div>{fault && <button className="clear-fault" onClick={clearFault}><X size={13} /> 返回正常流程</button>}</div>}

              <div className="concept-card"><div className="concept-head"><span className="concept-icon"><Database size={14} /></span><strong>本专题组件</strong><span>{scenario.nodes.length} NODES</span></div><div className="concept-chips">{scenario.nodes.map((node) => <span key={node.id}>{node.label}</span>)}</div></div>
            </aside>
          </div>
          <footer className="page-footer"><span>Kubernetes 是声明式系统：控制器持续比较期望状态与实际状态，并通过 API 协调收敛。</span><a href="https://kubernetes.io/docs/concepts/overview/" target="_blank" rel="noreferrer">官方概念文档 <ArrowRight size={12} /></a></footer>
        </section>
      </main>
    </div>
  );
}

function FlowCanvas({ scenario, step }: { scenario: Scenario; step: Step }) {
  const positions = scenario.nodes.length >= 8
    ? scenario.nodes.map((_, i) => ({ x: [15, 50, 85][i % 3], y: [17, 50, 83][Math.floor(i / 3)] }))
    : scenario.nodes.length === 7
      ? scenario.nodes.map((_, i) => ({ x: [15, 50, 85, 15, 50, 85, 50][i], y: [22, 22, 22, 62, 62, 62, 84][i] }))
      : scenario.nodes.length === 6
        ? scenario.nodes.map((_, i) => ({ x: [17, 50, 83][i % 3], y: i < 3 ? 32 : 70 }))
        : scenario.nodes.length === 5
          ? scenario.nodes.map((_, i) => ({ x: [17, 50, 83, 33, 67][i], y: i < 3 ? 34 : 70 }))
          : scenario.nodes.map((_, i) => ({ x: 50, y: 30 + i * (40 / Math.max(1, scenario.nodes.length - 1)) }));
  const active = step.active ?? [];
  const activePositions = active.map((id) => positions[scenario.nodes.findIndex((node) => node.id === id)]).filter(Boolean);
  const activeEdges = activePositions.slice(0, -1).map((pos, i) => ({ from: pos, to: activePositions[i + 1], key: `${pos.x}-${pos.y}-${i}` }));
  const id = `gradient-${scenario.id}`;
  return <div className="flow-canvas"><div className="canvas-grid" /><div className="canvas-glow" />
    <div className="zone-label control-zone"><span /> CONTROL PLANE</div><div className="zone-label node-zone"><span /> WORKER NODE</div>
    <svg className="flow-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id={id}><stop stopColor="var(--accent)" stopOpacity=".15"/><stop offset="1" stopColor="var(--accent)" stopOpacity=".9"/></linearGradient></defs>
      {scenario.nodes.slice(0, -1).map((node, i) => { const from = positions[i]; const to = positions[i + 1]; const isActive = active.includes(node.id) && active.includes(scenario.nodes[i + 1].id); return <g key={node.id}><line x1={from.x + 5} y1={from.y + 5} x2={to.x + 5} y2={to.y + 5} className={`base-edge ${isActive ? 'edge-active' : ''}`} stroke={isActive ? `url(#${id})` : undefined} />{isActive && <circle r="1.05" fill="var(--accent)" className="edge-particle"><animateMotion dur="2.1s" repeatCount="indefinite" path={`M ${from.x + 5} ${from.y + 5} L ${to.x + 5} ${to.y + 5}`} /></circle>}</g>; })}
      {activeEdges.map((edge) => <g key={edge.key}><path d={`M ${edge.from.x + 5} ${edge.from.y + 5} L ${edge.to.x + 5} ${edge.to.y + 5}`} className="active-edge" /><circle r="1.2" fill="var(--accent)" className="edge-particle"><animateMotion dur="1.8s" repeatCount="indefinite" path={`M ${edge.from.x + 5} ${edge.from.y + 5} L ${edge.to.x + 5} ${edge.to.y + 5}`} /></circle></g>)}
    </svg>
    {scenario.nodes.map((node, index) => { const Icon = node.icon; const isActive = active.includes(node.id); return <div key={`${node.id}-${index}`} className={`flow-node ${node.group ?? ''} ${isActive ? 'node-active' : ''}`} style={{ left: `${positions[index].x}%`, top: `${positions[index].y}%`, '--node-index': index } as React.CSSProperties}><span className="node-status"><i /></span><span className="node-icon"><Icon size={17} /></span><strong>{node.label}</strong><small>{node.sub}</small>{isActive && <span className="node-pulse" />}</div>; })}
    <div className="canvas-watermark">K8S / FLOW ENGINE</div>
  </div>;
}

export default App;
