---
title: Python 面向对象第一关：类与实例
date: 2026-12-15
categories:
  - python
tags:
  - Python
  - 面向对象
  - 类
  - 实例
---

很多 Python 初学者会写 `class`，却说不清 `self` 到底是什么、实例属性存在哪里、`a.bank` 为什么能读到类里的值。这篇是面向对象系列的第一关，只解决一个问题：**类和实例到底是什么关系**。读完你应该能解释 `a.deposit(200)` 背后发生了什么，并预判类属性与实例属性冲突时的结果。

## 1. 从一段银行账户代码说起

类是把数据和操作数据的行为装在一起。下面这个类有余额（数据），也能存钱取钱（行为）：

```python
class BankAccount:
    """银行账户：有余额，能存钱取钱。"""

    bank = "WorkBuddy Bank"   # 类属性：所有实例共享

    def __init__(self, owner, balance=0):
        self.owner = owner
        self.balance = balance

    def deposit(self, amount):
        self.balance += amount
        return self.balance

    def withdraw(self, amount):
        if amount > self.balance:
            raise ValueError("余额不足")
        self.balance -= amount
        return self.balance

    def info(self):
        return f"{self.owner} 在 {self.bank} 的余额是 {self.balance}"
```

创建两个实例并调用方法：

```python
a = BankAccount("Alice", 100)
b = BankAccount("Bob", 50)

a.deposit(200)
print(a.info())       # Alice 在 WorkBuddy Bank 的余额是 300
print(b.info())       # Bob 在 WorkBuddy Bank 的余额是 50
```

`a` 存钱后余额变了，`b` 完全没变。这不是理所当然的——它源于实例各自持有一份数据，下一节会看到这份数据存在哪里。

## 2. self 到底是什么

`self` 不是关键字，也不是魔法。它只是方法签名里的第一个参数名，你完全可以叫它 `this`。关键在于**调用时 Python 自动把实例塞进第一个参数**：

```python
a.deposit(200)                    # 等价于
BankAccount.deposit(a, 200)       # 手动把实例作为第一个参数传入
```

两种写法效果完全一样。所以 `self.balance` 并不是什么特殊语法，它就是"取这个实例的 `balance` 属性"。方法里的 `self` 指向谁，取决于这次调用是谁发起的。

这也解释了为什么定义方法时**必须**写第一个参数：调用 `a.deposit(200)` 时实例已经占了第一个位置，你写的 `200` 会落到第二个参数上。

## 3. __init__ 的职责：初始化，不是创建

一个常见误解是把 `__init__` 当成构造函数。实际上执行 `BankAccount("Alice", 100)` 时，实例已经被创建好了，Python 才调用 `__init__`，把新实例作为 `self` 传进去：

1. Python 创建新实例；
2. 把实例和参数一起传给 `__init__`；
3. 你在 `__init__` 里往 `self` 上挂属性。

因此 `__init__` 不返回实例（返回非 `None` 会报错），它只负责把实例初始化到可用状态。真正负责创建实例的是 `__new__`，但日常业务代码几乎不需要动它——只有实现单例、不可变类型等场景才会涉及。

## 4. 数据和方法住在不同地方

这是理解后续所有 OOP 内容的地基：

- **实例数据** → 存在每个实例的 `__dict__` 里
- **方法** → 存在类的 `__dict__` 里，所有实例共享

```python
print(a.__dict__)   # {'owner': 'Alice', 'balance': 100}
print(b.__dict__)   # {'owner': 'Bob', 'balance': 50}
```

你会发现 `__dict__` 里只有 `owner` 和 `balance`，没有 `deposit`、没有 `info`。方法不在实例身上，而是通过类共享的函数对象。

看一眼类字典（本机为 Python 3.13，不同版本内部字段略有差异）：

```python
print(list(BankAccount.__dict__.keys()))
# ['__module__', '__firstlineno__', '__doc__', 'bank', '__init__',
#  'deposit', 'withdraw', 'info', '__static_attributes__',
#  '__dict__', '__weakref__']
```

`deposit`、`withdraw`、`info` 和 `bank` 都在类里。所以一万个 `BankAccount` 实例并不会复制一万份方法代码，它们共享同一份函数对象，只各自持有一份数据字典。

## 5. 类属性与实例属性：第一个坑

`bank = "WorkBuddy Bank"` 写在类体里、不在 `__init__` 里，所以它是**类属性**。读 `a.bank` 时，Python 先在 `a.__dict__` 里找，找不到就去类里找——于是拿到了 `"WorkBuddy Bank"`。

坑出现在赋值时：

```python
a.bank = "My Bank"
print(a.bank)                # My Bank
print(b.bank)                # WorkBuddy Bank
print(BankAccount.bank)      # WorkBuddy Bank
print(a.__dict__)
# {'owner': 'Alice', 'balance': 100, 'bank': 'My Bank'}
```

`a.bank = ...` 并不会修改类属性，而是在 `a.__dict__` 里新增了一个 `bank`。从此 `a.bank` 优先读到实例自己的值，**遮蔽**了类属性；`b` 和类本身不受影响。

更危险的是**可变的类属性**：

```python
class Team:
    members = []      # 所有实例共享同一个列表

t1 = Team()
t2 = Team()
t1.members.append("Alice")
print(t2.members)     # ['Alice'] —— t2 也被改了
```

正确做法是把可变状态放到 `__init__` 里，让每个实例各自持有一份：

```python
class Team:
    def __init__(self):
        self.members = []
```

判断标准很简单：**如果属性的值是列表、字典或集合，就不要把它写成类属性**。

## 6. 练习与检查点

学完这一关，建议自己动手完成三个练习：

1. 给 `BankAccount` 加一个 `transfer(self, other, amount)`，从自己转钱给另一个账户，余额不足时抛 `ValueError`。
2. 创建两个账户，转账 80 元，打印双方的 `__dict__` 验证结果。
3. 先猜再运行：`a.bank = "My Bank"` 之后，`a.bank`、`b.bank`、`BankAccount.bank` 各是什么？

转账的参考答案刻意复用了已有方法，避免把校验逻辑写两遍：

```python
def transfer(self, other, amount):
    if amount > self.balance:
        raise ValueError("余额不足")
    self.withdraw(amount)
    other.deposit(amount)
```

第 3 题的答案是通向下一关的钥匙：赋值发生在实例字典里，读取则遵循"先实例、后类"的查找顺序。把这条查找链讲清楚，就是第二关「属性查找」的主题。

## 7. 参考文档

- [Python 官方文档：Classes](https://docs.python.org/3/tutorial/classes.html)
- [Python 语言参考：The standard type hierarchy（实例字典与类字典）](https://docs.python.org/3/reference/datamodel.html#the-standard-type-hierarchy)
- [Python 语言参考：Customizing class creation（`__new__` 与 `__init__`）](https://docs.python.org/3/reference/datamodel.html#customizing-class-creation)
