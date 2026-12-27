---
title: Go 逃逸分析：栈、堆与 GC 调优
date: 2023-02-05
categories:
  - go
tags:
  - Go
  - 逃逸分析
  - 内存分配
  - GC
  - pprof
---

Go 程序员很少手写 `new`/`malloc`，变量的分配位置由编译器在编译期通过**逃逸分析（Escape Analysis）**自动决定。一个变量到底落在栈上还是堆上，直接决定了它会不会进入 GC 的扫描范围，进而影响高频路径的吞吐与延迟。

本文从逃逸分析的两条核心原则讲起，给出查看分析结果的命令，逐条拆解六大常见逃逸场景，并用一个可复现的基准演示如何把 `pprof` 内存采样与 `-gcflags="-m"` 结合起来定位高 GC 的罪魁祸首，最后解释函数内联与逃逸分析的联动关系。文中编译器行为以 Go 1.20 的实现为准，属于实现细节而非语言规范，会随版本调整。

<!-- more -->

## 1. 逃逸分析：变量该住在栈上还是堆上

逃逸分析是 Go 编译器在编译阶段进行的静态数据流分析。它被编译进 `cmd/compile/internal/escape`，目标是判断每个变量（包括 `new`、`make`、复合字面量等隐式分配）能否安全地放在栈上。

### 1.1 两条核心原则

源码 `escape.go` 开头写明了必须保证的两个不变量，对应的正是两条工程上最好记的原则：

1. **生命周期原则**：指向栈对象的指针不能比栈对象活得更久。如果变量在函数返回后仍被外部引用，就必须分配到堆上，否则栈帧销毁后会留下悬空指针。
2. **内存占用原则（含禁止堆→栈指针）**：指向栈对象的指针不能存进堆里；同时单个对象如果太大，即使没有逃逸出当前函数，也会直接分配到堆上，避免撑爆 goroutine 的栈。

编译器先为函数内的变量与赋值关系构建一张带权有向图，再沿图检查是否存在违反上述不变量的流动路径；为了支持跨函数调用，它还会为每个函数记录「参数是否流向堆 / 返回值」的摘要（parameter tags）。

### 1.2 栈分配与堆分配的代价

| 维度 | 栈（Stack） | 堆（Heap） |
|---|---|---|
| 分配成本 | 移动栈顶指针，几条 CPU 指令 | 调用 `runtime.mallocgc` 找空闲块 |
| 回收方式 | 函数返回时随栈帧自动回收 | 由 GC 标记-清除追踪回收 |
| GC 负担 | 不参与 GC 扫描（除非被堆引用） | 增加堆活对象与扫描成本 |
| 适用对象 | 生命周期确定、体积适中 | 生命周期跨栈帧、体积过大或大小未知 |

注意「逃逸」和「堆分配」在输出里是两个相关但不同的词：`moved to heap` 说的是变量本身的存储位置被搬到堆；`escapes to heap` 说的是某个值（可能是临时对象或装箱后的值）的引用流到了堆。两者通常成对出现，但并非一一对应。

## 2. 如何查看逃逸分析结果

Go 编译器用 `-gcflags` 把内部决策打印到标准错误：

```bash
go build -gcflags="-m" main.go          # 简洁版：只看结论
go build -gcflags="-m -m" main.go       # 两次 -m：附带数据流路径与判定原因
go build -gcflags="-m -m -l" main.go    # -l 禁用内联，观察函数「原本」的逃逸行为
```

- 一个 `-m`：输出 `does not escape`、`escapes to heap`、`moved to heap` 等结论。
- 两个 `-m`：额外打印 `flow: ...` 数据流链路和 `(too large for stack)`、`(interface-converted)` 等判定依据，排查时几乎总是需要。
- `-l`：禁用函数内联。分析「函数自身」的逃逸行为时建议加上，否则内联会把调用方上下文带进来，结论会变（见第 5.3 节）。

常见输出的读法：

```text
main.go:8:2: u escapes to heap in NewUser:
main.go:8:2:   flow: ~r0 ← &u:
main.go:8:2:     from &u (address-of) at main.go:9:9
main.go:8:2:     from return &u (return) at main.go:9:2
main.go:8:2: moved to heap: u
```

`flow: ~r0 ← &u` 表示 `&u` 流向了返回值 `~r0`；因为调用方可能拿这个返回值做任意事情，编译器悲观地认为它流到了堆，于是 `u` 被 `moved to heap`。

## 3. 六大常见逃逸案例

下面六段代码均可用 `go build -gcflags="-m -m -l"` 复现，输出做了路径简化。

### 3.1 返回局部变量的指针（最经典）

```go
type User struct{ Name string }

func NewUser() *User {
    u := User{Name: "Alice"} // moved to heap: u
    return &u                // 函数返回后外部仍持有 &u
}
```

输出：

```text
main.go:8:2: u escapes to heap in NewUser:
main.go:8:2:   flow: ~r0 ← &u:
main.go:8:2:     from &u (address-of) at main.go:9:9
main.go:8:2:     from return &u (return) at main.go:9:2
main.go:8:2: moved to heap: u
```

*优化思考*：字段很少的小结构体（如只有 1~2 个机器字），直接 `return u` 传值往往比返回 `*User` 更快，省掉一次堆分配和后续 GC 扫描；结构体较大或需要表达「不存在」（`nil`）时再返回指针。

### 3.2 接口动态派发与装箱（`any` / `interface{}`）

当实参被装进 `...any` 或接口变量时，编译器需要把值连同类型信息打包成一个接口值。若该接口值可能存活到函数之外，装箱对象就会被分配到堆上；接口方法调用无法静态确定实现时，编译器也会更保守。典型触发点就是 `fmt.Println`：

```go
func Log() {
    x := 100
    fmt.Println(x) // 100 escapes to heap
}
```

双 `-m` 可以看到完整的装箱链路：

```text
main.go:14:14: 100 escapes to heap in Log:
main.go:14:14:   flow: {storage for ... argument} ← &{storage for 100}:
main.go:14:14:     from 100 (spill) at main.go:14:14
main.go:14:14:     from ... argument (slice-literal-element) at main.go:14:13
main.go:14:14:   flow: {heap} ← {storage for ... argument}:
main.go:14:14:     from ... argument (spill) at main.go:14:13
main.go:14:14:     from fmt.Println(... argument...) (call parameter) at main.go:14:13
main.go:14:14: 100 escapes to heap
```

注意 `fmt.Println` 的 `... argument does not escape`，但其中每个元素仍可能被单独装箱入堆；这也是热路径里 `fmt.Sprintf` / `fmt.Println` 容易成为分配热点的原因。

### 3.3 闭包引用外部局部变量

闭包捕获外层变量时，被捕获变量可能由「按值捕获」变成「按引用捕获」，只要闭包的生命周期可能超过外层函数，该变量就会逃逸：

```go
func Counter() func() int {
    count := 0 // moved to heap: count
    return func() int {
        count++
        return count
    }
}
```

输出：

```text
main.go:18:2: Counter capturing by ref: count (addr=false assign=true width=8)
main.go:19:9: func literal escapes to heap in Counter:
main.go:18:2: count escapes to heap in Counter:
main.go:18:2:   flow: {storage for func literal} ← &count:
main.go:18:2:     from count (captured by a closure) at main.go:20:3
main.go:18:2: moved to heap: count
main.go:19:9: func literal escapes to heap
```

这里同时发生了两件事：闭包对象自身逃逸，以及被按引用捕获的 `count` 逃逸。如果闭包只在当前函数内同步执行完（例如直接传给 `sort.Slice`），编译器通常能证明它不会逃逸，此时可以留在栈上。

### 3.4 切片 / Map 底层存储的引用逃逸

向切片（`[]*T`）或 Map（`map[string]*T`）的元素位置写入指针时，编译器无法证明这个指针不会随底层存储进入堆，于是把所指对象分配到堆上——即使这个切片本身没有逃逸：

```go
func SliceEscape() {
    s := make([]*int, 1) // s 本身未逃逸
    x := 42              // moved to heap: x
    s[0] = &x
    _ = s
}
```

输出：

```text
main.go:27:2: x escapes to heap in SliceEscape:
main.go:27:2:   flow: {heap} ← &x:
main.go:27:2:     from &x (address-of) at main.go:28:9
main.go:27:2:     from s[0] = &x (assign) at main.go:28:7
main.go:27:2: moved to heap: x
main.go:26:11: make([]*int, 1) does not escape
```

编译器对写入切片/Map 元素使用 `mutatorHole` 建模，保守地按「可能写入堆」处理；再叠加「堆里不能存指向栈的指针」这条不变量，`x` 就被推到堆上。Map 的 key/value 写入同理。

如果不需要指针语义，把元素类型从 `[]*int` 改为 `[]int`、把 `42` 直接按值存进去，就能彻底消除这次逃逸。

### 3.5 大对象与编译期大小未知

在 Go 1.20 的 `cmd/compile/internal/ir/cfg.go` 中，`ir.MaxStackVarSize` 为 `10 * 1024 * 1024`（10MB，针对显式变量声明），`ir.MaxImplicitStackVarSize` 为 `64 * 1024`（64KB，针对 `new`、`&T{}`、`make([]T, n)`、闭包对象等隐式分配）。`HeapAllocReason` 会据此把超大对象、隐式分配以及超长常量切片判定为 `too large for stack`，直接走堆；而编译期无法确定元素数量的 `make`，也无法在栈上静态规划出固定大小的底层数组。

```go
func BigObj() {
    s1 := make([]int, 10)    // does not escape（80B，栈上）
    s2 := make([]int, 10000) // escapes to heap（80000B > 64KB）
    _ = s1
    _ = s2
}

func MakeDynamic(n int) []int {
    return make([]int, n) // escapes to heap：长度来自运行期且被返回
}
```

输出节选：

```text
main.go:33:12: make([]int, 10) does not escape
main.go:34:12: make([]int, 10000) escapes to heap in BigObj:
main.go:34:12:   flow: {heap} ← &{storage for make([]int, 10000)}:
main.go:34:12:     from make([]int, 10000) (too large for stack) at main.go:34:12
inline.go:8:13: make([]int, n) escapes to heap in MakeDynamic:
inline.go:8:13:   flow: ~r0 ← &{storage for make([]int, n)}:
inline.go:8:13:     from return make([]int, n) (return) at inline.go:8:2
```

两点补充，避免把经验说法当成铁律：

- **10MB / 64KB 是编译器实现常量，不是语言规范**。不同 Go 版本的具体阈值或判定方式可能变化，不要写依赖精确阈值的代码。
- **显式声明与隐式分配的阈值不同**。显式 `var x T` 允许大到 10MB 仍留在栈上，而 `new`、`&T{}`、`make` 等隐式分配受 64KB 限制；变长 `make([]int, n)` 在 Go 1.20 中则直接因长度未知（`non-constant size`）走堆。

### 3.6 向 Channel 发送指针或含指针的结构体

编译器在编译期无法追踪数据经 channel 跨 goroutine 传递后的生命周期，因此只要把指针塞进 channel，该指针指向的对象必然逃逸：

```go
func ChanEscape(ch chan *User) {
    u := &User{Name: "Bob"} // moved to heap: u
    ch <- u
}
```

输出：

```text
main.go:41:7: &User{...} escapes to heap in ChanEscape:
main.go:41:7:   flow: u ← &{storage for &User{...}}:
main.go:41:7:     from u := &User{...} (assign) at main.go:41:4
main.go:41:7:   flow: {heap} ← u:
main.go:41:7:     from ch <- u (send) at main.go:42:5
main.go:41:7: &User{...} escapes to heap
```

即便 channel 本身只在本函数内创建和消费，发送指针这一动作也会让编译器保守地将其视为堆对象；同步传递小结构体时，直接发送值比发送 `*User` 更友好。

## 4. 工程调优核心准则

1. **不要盲目全用指针**：指针省去拷贝，却大概率带来堆逃逸与 GC 扫描压力；**小对象传值，大对象传指针**，需要 `nil` 语义时另作权衡。
2. **预设容量**：已知长度时用 `make([]T, 0, cap)` 预分配，避免运行期 `append` 反复扩容、重分配并复制旧底层数组。
3. **热路径慎用 `any`**：核心循环中减少 `fmt.Sprintf`、`fmt.Println`、`interface{}` 装箱，改用强类型拼接、`strconv` 或泛型。
4. **优先按值存入容器**：能用 `[]T` / `map[string]T` 就不要为了省几个字节改成 `[]*T` / `map[string]*T`。
5. **用数据而非直觉判断**：先用 `pprof` 找到真正的分配热点，再用 `-gcflags="-m -m"` 核对逃逸原因；大部分业务代码里，逃逸带来的绝对开销远小于锁竞争和 I/O，不必为了「零逃逸」牺牲可读性。

## 5. 演示：pprof + `-gcflags="-m"` 定位高 GC，以及内联与逃逸的联动

定位线上高 GC 占用的标准套路是：**pprof 找出「谁在分配」→ `-gcflags="-m -m"` 解释「为什么分配」→ 改造后复测**。

### 5.1 用 pprof 内存采样锁定热点函数

在线服务可以引入 `_ "net/http/pprof"` 并启动调试端口，然后按分配次数采样（找高频小对象时 `alloc_objects` 比 `alloc_space` 更敏感）：

```bash
curl -o mem.out "http://localhost:6060/debug/pprof/allocs?seconds=30"
go tool pprof -top -alloc_objects ./your-app mem.out
go tool pprof -http=:8080 -alloc_objects ./your-app mem.out
```

本地复现则更推荐用基准测试配合 `-memprofile`，可控且可重复。下面这段基准故意制造一次典型的「返回局部指针」逃逸：

```go
type Record struct {
    ID   int
    Name string
}

func MakeRecord(id int) *Record {
    r := Record{ID: id, Name: "alice"} // 逃逸点
    return &r
}

func FormatLog(id int) string {
    return "id=" + itoa(MakeRecord(id).ID)
}
```

运行采样并查看按分配次数排序的火焰数据：

```bash
go test -bench BenchmarkFormatLog -benchmem -memprofile=mem.out
go tool pprof -top -alloc_objects ./pkg.test mem.out
```

实测输出（Go 1.20，windows/amd64）：

```text
BenchmarkFormatLog-8   11013246   128.8 ns/op   47 B/op   3 allocs/op

      flat  flat%   sum%        cum   cum%
  11403525 40.56% 40.56%   11403525 40.56%  escapepprof.MakeRecord
  10911910 38.81% 79.37%   28115459   100%  escapepprof.FormatLog
   5800024 20.63%   100%    5800024 20.63%  escapepprof.itoa
```

`flat` 最高的是 `MakeRecord`，说明堆分配就发生在它内部。再用 `list` 精确到行：

```bash
go tool pprof -list MakeRecord ./pkg.test mem.out
```

```text
ROUTINE ======================== escapepprof.MakeRecord in pprof_test.go
  261.01MB   261.01MB (flat, cum) 50.29% of Total
         .          .     10:func MakeRecord(id int) *Record {
  261.01MB   261.01MB     11:	r := Record{ID: id, Name: "alice"}
         .          .     12:	return &r
         .          .     13:}
```

### 5.2 用 `-gcflags="-m -m -l"` 核对原因

拿到行号后，针对该包跑一次逃逸分析，注意加 `-l` 排除内联干扰：

```bash
go test -gcflags="-m -m -l" -bench=^$ -run=^$
```

```text
./pprof_test.go:11:2: r escapes to heap in MakeRecord:
./pprof_test.go:11:2:   flow: ~r0 ← &r:
./pprof_test.go:11:2:     from &r (address-of) at ./pprof_test.go:12:9
./pprof_test.go:11:2:     from return &r (return) at ./pprof_test.go:12:2
./pprof_test.go:11:2: moved to heap: r
```

第 11 行与 pprof `list` 指出的第 11 行完全吻合，原因正是第 3.1 节的「返回局部指针」。修复方式也很直接：`MakeRecord` 只用到 `ID`，改成返回 `Record` 值（或直接传 `id`），重新跑 `-benchmem` 即可确认 `allocs/op` 下降。

### 5.3 函数内联与逃逸分析的联动：为什么不加 `-l` 时可能「不逃逸」

一个常被面试问到的现象：明明写的是 `return &u`，`-gcflags="-m"` 却没报逃逸；加上 `-l` 之后立刻变成 `moved to heap: u`。原因在于编译阶段顺序——Go 编译器**先做函数内联，再对内联后的函数体做逃逸分析**（`cmd/compile/internal/gc/main.go` 中 `inline.InlinePackage` 位于 `escape.Funcs` 之前）。内联把调用方的上下文「摊开」到同一个函数里，逃逸分析就能看到指针后续到底有没有真的活出栈帧。

用基准对比最直观：

```go
type User struct{ Name string }

func NewUserInline() *User {
    u := User{Name: "Alice"}
    return &u
}

func Caller() string {
    p := NewUserInline()
    return p.Name
}
```

**开启内联**（默认）：

```text
./bench_test.go:8:2: u escapes to heap in NewUserInline:
./bench_test.go:8:2: moved to heap: u        # 独立编译该函数时的保守判定
./bench_test.go:13:20: inlining call to NewUserInline
```

```text
BenchmarkCaller-8      1000000000   0.85 ns/op   0 B/op   0 allocs/op
```

`-m` 依然会为「原始函数体」打印 `moved to heap`，但在 `Caller` 里内联展开后，代码等价于 `p := &User{...}; return p.Name`：`p` 只在栈上被读了一次 `Name` 就结束了，指针从未离开当前栈帧，于是逃逸分析解除该判定，SSA 甚至能把整个对象标量替换掉，最终 **0 allocs/op**。

**禁用内联**（`-gcflags="-l"`）：

```text
BenchmarkCaller-8        34143870  33.75 ns/op  16 B/op   1 allocs/op
```

`NewUserInline` 成为真正的跨栈帧调用，编译器只看它自己无法知道调用方会如何使用返回值，只能按生命周期原则把 `u` 放到堆上，于是每次调用都多出 1 次分配。

同样的联动也出现在变长 `make` 上：`func MakeStack(n int) int { s := make([]int, n); s[0] = 42; return s[0] }` 在 `n` 以常量 `10` 内联进调用方后是 `0 B/op`，禁用内联后变成 `80 B/op`、`1 allocs/op`。

**这条规律的工程含义**：

- 不要仅凭 `-gcflags="-m -l"` 的结论就断定线上一定发生堆分配；`-l` 回答的是「函数独立编译时的最坏情况」，适合做保守排查。
- 想确认真实分配，以 `-gcflags="-m -m"`（保留内联）+ `go test -benchmem` / `pprof` 的实测分配次数为准。
- 反过来，为了让编译器有机会做内联与标量替换，热路径上的小辅助函数不要太长、不要太复杂（超出内联预算就不会被内联），也尽量别跨包引入难以内联的间接调用。

## 6. 参考文档

- [Go FAQ：How do I know whether a variable is allocated on the heap or the stack?](https://go.dev/doc/faq#stack_or_heap)
- [The Go Programming Language Specification：Allocations](https://go.dev/ref/spec#Allocations)
- [cmd/compile/internal/escape/escape.go（逃逸分析不变量与数据流图）](https://github.com/golang/go/blob/go1.20/src/cmd/compile/internal/escape/escape.go)
- [cmd/compile/internal/escape/utils.go（HeapAllocReason 与判定原因）](https://github.com/golang/go/blob/go1.20/src/cmd/compile/internal/escape/utils.go)
- [cmd/compile/internal/ir/cfg.go（10MB / 64KB 栈分配阈值）](https://github.com/golang/go/blob/go1.20/src/cmd/compile/internal/ir/cfg.go)
- [cmd/compile/internal/gc/main.go（内联与逃逸分析的阶段顺序）](https://github.com/golang/go/blob/go1.20/src/cmd/compile/internal/gc/main.go)
- [Profiling Go Programs](https://go.dev/blog/pprof)、[pprof 文档](https://github.com/google/pprof/blob/main/doc/README.md)
