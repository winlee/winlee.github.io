---
title: 特斯拉笔试：树上最长交替颜色路径
date: 2026-11-30
categories:
  - 面试题
tags:
  - 面试题
  - Tesla
  - 树形DP
  - 算法
  - Go
  - Python
---

在特斯拉（Tesla）的技术笔试中，树结构上的最长路径与动态规划问题是一类高频考查题目。本文深入剖析一道极具代表性的真题——**树上最长交替颜色路径（Longest Alternating Color Path in Tree）**。题目要求在无向树中寻找一条相邻顶点字符互不相同的简单路径，并求出该路径所包含的最多顶点数。

本文将从题意建模、连通分量剪枝视角出发，推导出通用的树形动态规划（Tree DP）状态转移方程，并提供完整的 Go 和 Python 逐行注释解法，同时嵌入可视化交互动画，帮助大家吃透此类树上路径与直径问题的解题范式。

<!-- more -->

## 1. 题目描述与约束分析

### 1.1 题目信息

- **来源企业**：Tesla（特斯拉）
- **考察形式**：线上笔试（OA / Online Assessment）
- **核心算法**：无向树遍历、后序 DFS、树形动态规划（Tree DP / 树的直径变体）

### 1.2 题目输入与输出

给定两个主要输入：
1. **字符数组/字符串 `s`**：长度为 $n$，其中第 $i$ 个字符代表节点 $i$ 的颜色，且字符只包含 `'A'` 或 `'B'`。
2. **父节点数组 `a`**：长度为 $n$，其中 `a[i]` 表示节点 $i$ 的父节点编号。若 `a[i] == -1`，则节点 $i$ 为树的根节点。

**约束条件**：
- 树是**无向树**（无环连通图）。
- 路径必须是**简单路径**（Simple Path）：路径上的顶点不能重复访问，不能回头走点。
- **相邻交替约束**：路径上任意相邻的两个顶点，其字符不能相同（即必须形如 `A - B - A - B...` 或 `B - A - B - A...`）。

**求解目标**：
- 满足上述条件的合法路径中，**最多包含多少个顶点**（注意：题目要求的是**顶点数量（Vertex Count）**，而非边的数量；单个节点自身的顶点数为 1）。

---

## 2. 样例拆解与树形可视化

### 2.1 官方样例数据

- `s = "ABBAB"`
- `a = [-1, 0, 0, 0, 2]`

节点映射关系如下：
- 节点 0：字符 `A`，父节点 `-1`（根）
- 节点 1：字符 `B`，父节点 `0`
- 节点 2：字符 `B`，父节点 `0`
- 节点 3：字符 `A`，父节点 `0`
- 节点 4：字符 `B`，父节点 `2`

### 2.2 树形结构与边有效性分析

根据父节点数组构建的树结构如下：

{% mermaid %}
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#eef2f7','primaryTextColor':'#1f2933','primaryBorderColor':'#8795a1','lineColor':'#52606d','fontSize':'14px'}}}%%
flowchart TD
    N0["0 (A)"]
    N1["1 (B)"]
    N2["2 (B)"]
    N3["3 (A)"]
    N4["4 (B)"]

    N0 ===|"合法: A - B"| N1
    N0 ===|"合法: A - B"| N2
    N0 -.->|"❌ 同色无效: A - A"| N3
    N2 -.->|"❌ 同色无效: B - B"| N4

    classDef valid fill:#d1fae5,stroke:#059669,stroke-width:2px;
    classDef invalid fill:#fee2e2,stroke:#dc2626,stroke-width:2px,stroke-dasharray: 5 5;
    classDef highlight fill:#fef3c7,stroke:#d97706,stroke-width:3px;

    class N0,N1,N2 highlight;
    class N3,N4 invalid;
{% endmermaid %}

我们对每条边进行交替合法性检查：
1. **边 (0, 1)**：`s[0] = 'A'`, `s[1] = 'B'`，字符不同，**允许通行**。
2. **边 (0, 2)**：`s[0] = 'A'`, `s[2] = 'B'`，字符不同，**允许通行**。
3. **边 (0, 3)**：`s[0] = 'A'`, `s[3] = 'A'`，字符相同，**同色冲突，禁止通行**。
4. **边 (2, 4)**：`s[2] = 'B'`, `s[4] = 'B'`，字符相同，**同色冲突，禁止通行**。

### 2.3 路径枚举与答案核验

- 尝试路径 `1(B) - 0(A) - 3(A)`：0 与 3 相邻且都是 A，**非法**。
- 尝试路径 `4(B) - 2(B)`：2 与 4 相邻且都是 B，**非法**。
- 单条边合法路径：
  - `1(B) - 0(A)`：包含 2 个顶点。
  - `2(B) - 0(A)`：包含 2 个顶点。
- 在节点 0 处拼接两条合法分支：
  - `1(B) - 0(A) - 2(B)`：字符序列为 `B -> A -> B`，相邻均不同，合法！
  - 路径包含顶点数：`{1, 0, 2}` 共 **3** 个顶点。

因此，最长合法交替路径长度为 **3**。

---

## 3. 算法核心思路：从剪枝到树形动态规划（Tree DP）

### 3.1 核心观察：森林中的树直径

如果把整棵树中所有连接**相同字符**节点的边直接切断，原来的大树会被分割为若干个互不连通的**子树（森林）**。

在每一个独立的连通块内：
- 任意两个相邻节点的字符都不同；
- 连通块内的**任意简单路径**都必然满足交替颜色要求！

因此，原问题等价于：**在所有合法的交替连通分量中，求每棵树的直径（最长简单路径包含的节点数），并取所有连通块直径的全局最大值**。

### 3.2 树形 DP 状态定义与自底向上转移

我们无需显式拆图或删边，只需从树根出发做一次**后序深度优先搜索（Post-order DFS）**即可：

1. **状态定义**：
   设 `dfs(u)` 返回以节点 $u$ 为起点、**向其子树向下延伸**的最长合法交替单链的顶点数。
   - 基础值：$u$ 自身单点即构成一条长度为 1 的链，初始 `max_down = 1`。

2. **遍历子节点与交替校验**：
   遍历 $u$ 的每一个子节点 $v$：
   - 递归调用 `len_v = dfs(v)`，获取以 $v$ 为起点的最长向下链长。
   - **检查字符是否交替**：
     - 若 $s[u] \neq s[v]$：边 $(u, v)$ 有效，该链可以和 $u$ 拼接，向下延伸长度为 `1 + len_v`。
     - 若 $s[u] == s[v]$：边 $(u, v)$ 无效，不能经由此边向上延展。但注意：**子节点 $v$ 的内部依然可能包含长路径**，因此必须递归执行 `dfs(v)`，只是在计算 $u$ 的链长时忽略该分支。

3. **维护前两大分支（拐角合并）**：
   在树中，任意一条简单路径必然在其**最高节点**（即路径上两端点的最近公共祖先 LCA，记为 $u$）发生拐弯或在此终止。
   对于节点 $u$：
   - 从所有满足 $s[u] \neq s[v]$ 的子节点中，维护向下的**最长链 `first_max`** 与**次长链 `second_max`**。
   - 以 $u$ 为最高转折点的最长交替路径包含的顶点数为：
     $$\text{path\_len} = 1 + \text{first\_max} + \text{second\_max}$$
   - 全局答案 `ans` 在遍历过程中实时更新：
     $$\text{ans} = \max(\text{ans}, 1 + \text{first\_max} + \text{second\_max})$$

4. **函数返回值**：
   `dfs(u)` 向上层父节点返回单侧最长链：
   $$\text{return } 1 + \text{first\_max}$$

---

## 4. 交互式动画演示

为了更直观地理解树的构建、递归调用栈回溯、无效同色边剪枝以及最高点合并双分支的过程，推荐使用下方交互式可视化演示工具：

> 🎯 **在线体验地址**：[树上最长交替颜色路径 - 可视化交互演示](https://4mmhnj7s4xnhr.doubao.link/app/app_17k1yjc1n4p)

<div style="position: relative; width: 100%; padding-bottom: 60%; margin: 1.5rem 0; border-radius: 8px; overflow: hidden; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08); border: 1px solid #e2e8f0;">
  <iframe src="https://4mmhnj7s4xnhr.doubao.link/app/app_17k1yjc1n4p" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;" allowfullscreen loading="lazy"></iframe>
</div>

**动画观察重点**：
1. **剪枝标识**：注意观察边 `(0, 3)` 与 `(2, 4)` 变红断开的瞬间，表示相邻同色字符被阻断。
2. **后序回溯**：节点 4 回溯给节点 2 时长度为 1，但因同色未被 2 采纳；节点 1 和节点 2 回溯给根节点 0 时均为 1，且与 0 字符不同。
3. **拐点拼接**：在根节点 0 处，左边子链长 1，右边子链长 1，根节点自身占 1，三者拼接出 `1 + 1 + 1 = 3` 的最长路径。

---

## 5. 完整代码实现与逐步骤说明

### 5.1 Go 语言实现

在 Go 语言中，我们使用切片切片 `[][]int` 构建邻接表。利用闭包后序遍历树结构，避免多余内存分配。

```go
package main

import (
	"fmt"
)

// LongestAlternatingPath 计算树上相邻字符不同的最长简单路径顶点数
func LongestAlternatingPath(s string, a []int) int {
	n := len(s)
	// 边界条件：空节点或单节点
	if n <= 1 {
		return n
	}

	// 步骤 1：定位根节点并构建子节点邻接表
	root := -1
	children := make([][]int, n)
	for i, parent := range a {
		if parent == -1 {
			root = i // a[i] == -1 表示根节点
		} else {
			children[parent] = append(children[parent], i)
		}
	}

	// 全局最优解（顶点数），至少为 1（任选单个顶点）
	ans := 1

	// 步骤 2：定义树形 DP 递归函数
	// dfs 返回以节点 u 为起点，在其子树中向下延伸的最长交替路径顶点数
	var dfs func(u int) int
	dfs = func(u int) int {
		firstMax := 0  // 合法子节点向下的最长链长
		secondMax := 0 // 合法子节点向下的次长链长

		// 遍历所有孩子节点
		for _, v := range children[u] {
			lenV := dfs(v)

			// 步骤 3：交替合法性检查（相邻字符不能相同）
			if s[u] != s[v] {
				// 维护前两大链长
				if lenV > firstMax {
					secondMax = firstMax
					firstMax = lenV
				} else if lenV > secondMax {
					secondMax = lenV
				}
			}
		}

		// 步骤 4：以 u 为转折点（最高祖先），计算经过 u 的最长交替路径顶点数
		// 路径形态为：子分支 1 -> u -> 子分支 2
		currentPath := 1 + firstMax + secondMax
		if currentPath > ans {
			ans = currentPath
		}

		// 步骤 5：向父节点返回单侧最长链（包含 u 自身）
		return 1 + firstMax
	}

	// 从根节点启动 DFS
	dfs(root)

	return ans
}

func main() {
	// 样例测试
	s := "ABBAB"
	a := []int{-1, 0, 0, 0, 2}
	result := LongestAlternatingPath(s, a)
	fmt.Printf("样例测试输出: %d (预期: 3)\n", result)

	// 补充边界测试 1：单节点
	fmt.Printf("边界测试 1: %d (预期: 1)\n", LongestAlternatingPath("A", []int{-1}))

	// 补充边界测试 2：全部相同字符（无法跨边走）
	fmt.Printf("边界测试 2: %d (预期: 1)\n", LongestAlternatingPath("AAAA", []int{-1, 0, 1, 2}))

	// 补充测试 3：交替链状树
	fmt.Printf("边界测试 3: %d (预期: 4)\n", LongestAlternatingPath("ABAB", []int{-1, 0, 1, 2}))
}
```

#### Go 实现关键细节说明：
1. **动态寻根**：不假定根节点一定为 0，而是遍历 `a` 数组通过 `parent == -1` 准确定位 `root`。
2. **维护前两大变量**：仅需两个整型变量 `firstMax` 和 `secondMax` 实时打擂台，空间复杂度 $O(1)$，优于排序子节点耗费的开销。
3. **递归顺序**：即便 $s[u] == s[v]$，递归 `dfs(v)` 也必须先执行，以确保子树内的可能最优解被计算。

---

### 5.2 Python 3 实现

Python 代码简洁直观，借助闭包与 `nonlocal` 维护全局结果。针对深度较大的极端退化树，可显式设置系统递归深度。

```python
import sys
from typing import List

# 提高递归深度上限，防止极限数据退化为单链时爆栈
sys.setrecursionlimit(200000)

def longest_alternating_path(s: str, a: List[int]) -> int:
    """
    计算树上相邻字符不同的最长简单路径顶点数。

    :param s: 节点字符构成的字符串，字符仅为 'A' 或 'B'
    :param a: a[i] 为节点 i 的父节点，-1 代表根节点
    :return: 最多包含的顶点数量
    """
    n = len(s)
    if n <= 1:
        return n

    # 步骤 1：构建子节点列表与查找根节点
    root = -1
    children = [[] for _ in range(n)]
    for i, parent in enumerate(a):
        if parent == -1:
            root = i
        else:
            children[parent].append(i)

    ans = 1

    # 步骤 2：后序树形 DP 递归
    def dfs(u: int) -> int:
        nonlocal ans
        first_max, second_max = 0, 0

        for v in children[u]:
            len_v = dfs(v)

            # 步骤 3：判断相邻两节点字符是否交替
            if s[u] != s[v]:
                if len_v > first_max:
                    second_max = first_max
                    first_max = len_v
                elif len_v > second_max:
                    second_max = len_v

        # 步骤 4：以 u 为转折点的最长路径长度（节点数）
        ans = max(ans, 1 + first_max + second_max)

        # 步骤 5：返回以 u 为起点向下延伸的单侧最长链
        return 1 + first_max

    dfs(root)
    return ans


if __name__ == "__main__":
    # 样例验证
    s = "ABBAB"
    a = [-1, 0, 0, 0, 2]
    res = longest_alternating_path(s, a)
    print(f"样例测试输出: {res} (预期: 3)")

    # 边界 1：单节点
    print(f"边界测试 1: {longest_alternating_path('A', [-1])} (预期: 1)")

    # 边界 2：全同色
    print(f"边界测试 2: {longest_alternating_path('AAAA', [-1, 0, 1, 2])} (预期: 1)")

    # 边界 3：完全交替链
    print(f"边界测试 3: {longest_alternating_path('ABAB', [-1, 0, 1, 2])} (预期: 4)")
```

---

## 6. 复杂度分析与常见边界坑点

### 6.1 复杂度分析

- **时间复杂度**：$\mathcal{O}(n)$
  - 构建邻接表遍历一次数组 $a$，耗时 $\mathcal{O}(n)$；
  - DFS 遍历中，树上的每个节点被访问一次，每条树边被检查一次；
  - 在每个节点上仅遍历其子节点并维护两个最大值，无额外嵌套循环；
  - 总体运行时间为严格的线性 $\mathcal{O}(n)$。
- **空间复杂度**：$\mathcal{O}(n)$
  - 邻接表存储树结构需要 $\mathcal{O}(n)$ 空间；
  - 递归调用栈在树完全平衡时为 $\mathcal{O}(\log n)$，在最坏情况（退化成一条单链）下为 $\mathcal{O}(n)$；
  - 总体空间复杂度为 $\mathcal{O}(n)$。

### 6.2 常见面试失分陷阱

1. **混淆“顶点数”与“边数”**：
   - 题目特别标明要求的是**顶点数**。若按传统边长计算，单点长度为 0，而顶点数应为 1。拐点合并公式为 `1 + first_max + second_max` 而非 `first_max + second_max`。
2. **贪心忽略“拐角路径”**：
   - 最长路径不一定是从根直通叶子的单链，绝大多数情况下是由某个 LCA 节点连接两个不同子分支拼接而成的“倒 V 型”路径。
3. **同色分支提前截断导致漏解**：
   - 错误写法：在循环子节点前判断 `if s[u] == s[v]: continue`。
   - 危害：如果子节点 $v$ 与 $u$ 同色，边 $(u, v)$ 确实断开，但 $v$ 的**子树内部**完全可能存在极长的交替路径！因此必须先递归遍历子树，仅在向 $u$ 汇报与合并时忽略此边。
4. **假设根节点为 0**：
   - 输入数组 `a` 中 `-1` 的位置不一定固定在下标 0，算法必须动态扫描确定 `root`。

---

## 7. 拓展对比：LeetCode 相似题目

本题是经典算法题目的组合演化版，刷透以下题目可举一反三：

| 题目编号 | 题目名称 | 核心相通点 |
| :--- | :--- | :--- |
| **LeetCode 2246** | [相邻字符不同的最长路径](https://leetcode.cn/problems/longest-path-with-different-adjacent-characters/) | **本题原题版**（字符集从 A/B 扩展至 26 个小写字母，其余要求完全一致） |
| **LeetCode 543** | [二叉树的直径](https://leetcode.cn/problems/diameter-of-binary-tree/) | 树形 DP 计算直径的标准模板（左右子树深度求和） |
| **LeetCode 124** | [二叉树中的最大路径和](https://leetcode.cn/problems/binary-tree-maximum-path-sum/) | 维护单侧最大贡献值与全局拐弯更新的最优解模式 |
| **LeetCode 687** | [最长同值路径](https://leetcode.cn/problems/longest-univalue-path/) | 具有边染色约束的树形路径求值问题 |

---

## 8. 参考文档

1. [LeetCode 2246. Longest Path With Different Adjacent Characters](https://leetcode.com/problems/longest-path-with-different-adjacent-characters/)
2. [树形动态规划与树的直径算法 - OI Wiki](https://oi-wiki.org/dp/tree/)
3. [交互式算法可视化演示 - 豆包Link](https://4mmhnj7s4xnhr.doubao.link/app/app_17k1yjc1n4p)
