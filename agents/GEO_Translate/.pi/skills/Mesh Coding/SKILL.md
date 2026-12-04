---
name: geometry-nodes-coding
description: 当用户给出具体的数学或视觉建模描述，需要写成可运行、一步接一步、逐元素计算用「域/场」写的 trimesh/numpy 处理链时加载。
---

# 几何节点式代码风格

代码有两条主线，缺一不可：

1. **链**：模块 = 顶层 `def`，从上到下串起来，每段能单独验证。
2. **域**：模块内部的逐元素计算，先在该域上把值算成数组（**场**），再一次性作用到几何上（**汇点**）。这是几何节点里 `Position`、`Normal`、`Set Position` 的那套东西。

## 一、契约（四条硬规则）

1. 一个模块 = 一个顶层 `def`：`def` 天生有名字、有入口、有出口、能单独调用，是模块该有的全部特征。它和几何节点里的节点组是同一件东西：名字是组名，参数是输入口，`return` 是输出口，函数体是组内节点，链路段按顺序的调用就是图上的连线。

`def` 只是外壳，不是判据。判据是：**这个 def 说不说得清它接住什么、交出什么。**
- 说不清 → 塞回调用它的那个函数里
- 两个 def 之间插不进任何东西 → 并成一个
- 名字用动词短语，读出来就是那句话的谓语：`seed_inside` 读作"在里面撒种子"，`cut_cells` 读作"切成块"

模块内部可以有场/汇点辅助函数（见第二节），它们**不是模块**，不进链路块。

不用 `class`：模块之间顺流而下，一旦存了状态，这些函数就不能再单独喂一份假数据去试。每个模块必须能单独跑通。

2. 函数头固定三行：接住 / 交出 / 只管。写**交接契约**：类型 + 形状 + 单位/轴。几何节点的连线带类型，文字版也必须带。函数体第一句就把数学量写成变量。

3. 模块之间禁止互相调用。链路是线性的；真有分支，就在链路块里画出来，不能藏在函数体里。

4. 只读输入，失败即断链。
- 要改就在副本上改，不原地修改传进来的对象
- 参数不合法、结果为空，就在那一步抛异常并说清原因；禁止返回 `None` 或空壳。

## 二、域：先算数组，再作用到几何

「域」就是元素集合：`POINT`（点）、`FACE`（面）、`CELL`（这里的每个 cell）……一个场只在某个域上才有"每个元素一个值"。

每个模块内部固定两段：

```python
# 场：只接收/返回数组，不碰几何；不知道有多少元素
def cell_offsets(seeds, center, epsilon, t):
    """域: CELL — 每个 cell 的平移向量 (len(cells), 3)"""
    direction = seeds - center
    ...

# 汇点：把域上的场一次性作用到几何
def apply_offsets(cells, offsets):
    for cell, offset in zip(cells, offsets):
        out = cell.copy()
        out.apply_translation(offset)
```

写法要求：

- **场函数只碰数组**，名字读作"每个元素的值"；域写在 docstring 或注释里，不需要任何显式声明，也没有检查器
- **几何只出现在汇点**；`Trimesh` 对象的复制、平移、切片都在汇点或模块本身，不在场函数里
- 常见的转换就那几步：先算整个域的数组（位置、方向、距离、偏移），再 `zip` 回去一次性 apply
- **拓扑操作不做成场**：切分、Delaunay、实例化这类"改变元素集合"的步骤，以及顺序相关（下一个依赖上一个）的筛选，老实写成黑盒函数，注释说明"这里改了域/是顺序的"，别硬装成逐元素表达式

## 三、链路声明格式

文件最上方（docstring 或注释）放一个链路块。箭头是连线，冒号后面是 socket 类型：

```python
# 链路（唯一顺序；模块之间不许互相调用）
#   butter : Trimesh（封闭、水密、单位 m、Z 向上）
#     │ seed_inside(n=40)
#     ▼
#   seeds  : ndarray (40,3)
#     │ cut_cells()
#     ▼
#   cells  : list[Trimesh] × 40（各自独立、封闭）
#     │ push_apart(t=1.0)
#     ▼
#   parts  : list[Trimesh]
```

要求：每个交接都在这里出现且只出现一次；类型和形状必须写清；有分支就画出来。**AI 先把这块填出来，再补函数实现**。

## 四、完整示例：黄油切开（按照这个模板来写）

```python
"""
黄油切开。三个模块，一条链。

链路（唯一顺序；模块之间不许互相调用）
  butter : Trimesh（封闭、水密、单位 m、Z 向上）
    │ seed_inside(n=40)
    ▼
  seeds  : ndarray (40,3)，网格内部的世界坐标
    │ cut_cells()
    ▼
  cells  : list[Trimesh] × 40，各自独立、封闭
    │ push_apart(seeds, epsilon, t)
    ▼
  parts  : list[Trimesh] × 40，沿种子方向错开，形状不变

写法：每个模块内部先算「场」（域上的数组），再在「汇点」一次性作用到几何。
        域只写在注释里：POINT / CELL。
"""

import numpy as np
import trimesh
from scipy.spatial import cKDTree, Delaunay

# 每个模块交出的状态，按链路顺序；mesh_view 靠它切换阶段
STAGES = ("seeds", "cells", "parts")

# viewer 靠它生成控件；default 必须能直接 build 成功
SCHEMA = {
    "n":   {"type": "int",   "min": 8,     "max": 48,    "default": 24},
    "eps": {"type": "float", "min": 0.0,   "max": 0.008, "default": 0.003},
    "t":   {"type": "float", "min": 0.0,   "max": 2.0,   "default": 1.0},
}

# ============================================================
# 场：只算数组，不碰 trimesh
# ============================================================
def candidate_positions(lo, hi, count, rng):
    """域: POINT — 每个候选种子的位置 (count, 3)"""
    return rng.uniform(lo, hi, size=(count, 3))


def inside_box(pos, center, half):
    """域: POINT — 每个候选点是否在盒内 (count,) bool"""
    return np.all(np.abs(pos - center) <= half, axis=1)


def greedy_spacing(batch, r_min, kept):
    """域: POINT — 顺序相关的稀疏筛选（下一个点依赖上一个，不算纯场）"""
    tree = cKDTree(kept) if len(kept) else None
    for p in batch:
        if tree is None or tree.query(p, k=1)[0] >= r_min:
            kept = np.vstack([kept, p])
            tree = cKDTree(kept)
    return kept


def cell_offsets(seeds, center, epsilon, t, lam=4.0, omega=10.0):
    """域: CELL — 每个 cell 的平移向量 (len(cells), 3)"""
    direction = seeds - center
    length = np.linalg.norm(direction, axis=1, keepdims=True)
    unit = np.divide(direction, length, out=np.zeros_like(direction), where=length > 1e-12)
    envelope = 1.0 - np.exp(-lam * t) * np.cos(omega * t)
    return unit * (epsilon * envelope)


def seeds_of(cells, seeds):
    """域: CELL — 按 cell 顺序取种子位置（切空的 cell 会被跳过，所以按 cell_id 对齐）"""
    return np.asarray([seeds[cell.metadata["cell_id"]] for cell in cells])


# ============================================================
# 汇点：把域上的场一次性作用到几何
# ============================================================
def apply_offsets(cells, offsets):
    moved = []
    for cell, offset in zip(cells, offsets):
        out = cell.copy()
        out.apply_translation(offset)
        moved.append(out)
    return moved


# ============================================================
# 模块一：撒种子
#
# 接住：trimesh.Trimesh，1 个，封闭水密，单位 m，Z 向上
# 交出：np.ndarray，形状 (N,3)，网格内部的世界坐标，N ≤ n
# 只管：点在哪。点定了块就定了，切的事留给下一块。
# ============================================================
def seed_inside(mesh, n=40, r_min=None, rng_seed=0):
    rng = np.random.default_rng(rng_seed)
    lo, hi = mesh.bounds
    center = 0.5 * (lo + hi)
    half = 0.5 * (hi - lo)

    # 体积换成密度：平均一颗点占这么大的地方，间距按它的 0.6 倍
    if r_min is None:
        r_min = 0.6 * (mesh.volume / n) ** (1.0 / 3.0)

    kept = np.empty((0, 3))
    for _ in range(64):
        pos = candidate_positions(lo, hi, n * 8, rng)   # 场：候选点
        pos = pos[inside_box(pos, center, half)]        # 场：筛掉盒外
        kept = greedy_spacing(pos, r_min, kept)         # 喂给顺序筛选
        if len(kept) >= n:
            return kept[:n]

    raise RuntimeError(f"只撒出 {len(kept)} 颗，密度再放宽一些")

# ============================================================
# 模块二：切块
#
# 接住：trimesh.Trimesh（同一个网格）+ ndarray (N,3) 种子坐标
# 交出：list[trimesh.Trimesh]，N 块，每块只含一颗种子，断面封口
# 只管：怎么分。不碰位置，不碰材质，不改输入网格。
#
# 对第 i 块，只跟 Delaunay 邻居切——再远的种子，它的切面碰不到这块。
# 每刀是两颗种子连线的垂直平分面，保留离 s_i 近的那一侧。
# 这里不用布尔：切平面自带封口，布尔逐次累加会攒误差、出非流形。
# 这是拓扑操作（改了元素集合），不做成场。
# ============================================================
def cut_cells(mesh, seeds):
    seeds = np.asarray(seeds)
    tri = Delaunay(seeds)

    neighbors = [set() for _ in range(len(seeds))]
    for simplex in tri.simplices:
        for a in simplex:
            neighbors[a].update(b for b in simplex if b != a)

    cells = []
    for i in range(len(seeds)):
        piece = mesh.copy()
        for j in sorted(neighbors[i]):
            n = seeds[i] - seeds[j]                          # 法线指向 s_i
            n /= np.linalg.norm(n)
            origin = 0.5 * (seeds[i] + seeds[j])
            piece = piece.slice_plane(origin, n, cap=True)   # 保留 +n 侧，即 s_i 侧
            if piece is None or piece.is_empty:
                break
        if piece is not None and not piece.is_empty:
            piece.metadata["cell_id"] = i
            cells.append(piece)

    return cells

# ============================================================
# 模块三：撑开一道缝
#
# 接住：list[trimesh.Trimesh]，N 块（各自封闭）+ ndarray (N,3) 种子坐标
# 交出：list[trimesh.Trimesh]，N 块，各自沿「种子相对中心」方向错开
# 只管：位置。形状一个顶点都不动，输入块只读。
#
# 方向不用面积加权法线：封闭网格的面积加权法线求和恒为零向量，推不动。
# 改用种子相对全体种子的平均位置——每块各走各的方向，缝就露出来了。
# 时间是闭式回弹 1 - e^(-λt)·cos(ωt)，不是弹簧模拟，所以每帧结果固定。
# ============================================================
def push_apart(cells, seeds, epsilon=0.0015, t=0.0, lam=4.0, omega=10.0):
    center = np.asarray(seeds).mean(axis=0)
    offsets = cell_offsets(seeds_of(cells, seeds), center, epsilon, t, lam, omega)  # 场
    return apply_offsets(cells, offsets)                                            # 汇点

# ============================================================
# 总装：唯一入口。stage=None 跑完整链；给段名就累计跑到那段并返回
# ============================================================
def build(n=24, eps=0.003, t=1.0, stage=None):
    if stage is not None and stage not in STAGES:
        raise ValueError(f"stage 必须是 {STAGES} 之一，收到 {stage!r}")

    butter = trimesh.creation.box(extents=(0.12, 0.06, 0.04))
    seeds = seed_inside(butter, n=n)
    if stage == "seeds":
        return seeds
    cells = cut_cells(butter, seeds)
    if stage == "cells":
        return cells
    return push_apart(cells, seeds, epsilon=eps, t=t)


if __name__ == "__main__":
    trimesh.Scene(build()).show()
```

## 五、分段预览

`STAGES` + `build(stage=...)` 是分段观察接口，写完不用再加导出函数。调用 `mesh_view`：

- 只给 `script` 一个参数，窗口就打开了
- 窗口按 `SCHEMA` 自动生成滑块，参数初值用 `default`
- “stage” 滑块按 `STAGES` 切换：选第 k 段 = 从原料累计跑完模块一~k，不是单独跑模块 k
- 每段返回 `Trimesh` / `ndarray (N,3)` / `PointCloud` / `list[Trimesh]`，viewer 按类型决定画网格还是点云

## 六、自检清单

交稿前逐条过：

- [ ] `def` 数 = 链路块里的步数（场/汇点辅助函数不算模块）
- [ ] 每个交接都在链路块出现且只出现一次，写明类型、形状、单位/轴
- [ ] 模块之间没有互调；顺序只出现在链路段
- [ ] 没有 `class`、没有全局状态、没有隐藏参数
- [ ] 每个模块能单独喂一份假数据跑通
- [ ] 模块只读输入，不原地修改
- [ ] 非法输入、空结果在当步抛异常，没有 `None` 往下传
- [ ] 函数名是动词短语，能读成一句话的谓语
- [ ] 逐元素计算拆成「场」和「汇点」：场函数只碰数组，几何只在汇点出现
- [ ] 每个场的域写在注释里（POINT / FACE / CELL…）；改域/顺序相关的操作如实标成黑盒
- [ ] 文件里有 `STAGES`，顺序与链路块一致
- [ ] `build(**params, stage=None)` 在每段提前返回；`stage` 是累计状态，不是单独跑某段
- [ ] 每段返回 `Trimesh` / `ndarray (N,3)` / `PointCloud` / `list[Trimesh]`，`mesh_view` 能识别
