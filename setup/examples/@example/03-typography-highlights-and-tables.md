---
view-mode: preview
cssclasses:
  - noyaml
type: guide
status: current
updated: 2026-12-25 16:55:15
summary: 用四种高亮、六种任务状态、射线求交代码和进度条练习排版。
tags:
  - example
  - typography
  - codeblock
  - table
---

# 03 · 高亮、任务、代码与表格

[返回示例目录](@INDEX.md)

## 四色高亮

给高亮文字叠加斜体或粗体，XPKM 主题会为它们配色。也可以选中文字，用编辑工具栏添加标记。

1. `写法 ==定义==`　==暖黄，标出定义==
2. `写法 *==提醒==*`　*==珊瑚红，提示易错点==*
3. `写法 **==结论==**`　**==青绿，突出结论==**
4. `写法 ***==术语==***`　***==天蓝，突出术语==***

启用 Dataview 行内查询后，以等号开头的行内代码会触发查询。上面加了「写法」前缀，让高亮标记按原样显示。

启用代码工具后，按住 `Ctrl` 或 `⌘` 点击行内代码即可复制。试试 `sample_count = 8`。

## 任务状态

启用三态切换后，点击第一项试试从待办到进行中再到完成的变化。其他标记可在编辑视图直接输入。

- [ ] `[ ]` 待办
- [/] `[/]` 进行中
- [x] `[x]` 已完成
- [!] `[!]` 重要
- [?] `[?]` 待确认
- [-] `[-]` 已取消

## 代码块

### 短命令

在库根运行下面的命令可以离线检查 XPKM 环境。

```powershell
python -B setup/tools/xpkm/xpkm.py --vault . doctor --offline
```

### 多行代码

用 Python 3.10 或更新版本试算射线与球的交点。阅读时可以点击行号旁的折叠按钮，收起函数体。

```python
from dataclasses import dataclass
import math

@dataclass
class Sphere:
    center: tuple[float, float, float]
    radius: float

    def intersect_ray(self, origin: tuple[float, float, float], direction: tuple[float, float, float]) -> float | None:
        oc = tuple(o - c for o, c in zip(origin, self.center))
        a = sum(d * d for d in direction)
        if a == 0.0:
            raise ValueError("direction must not be zero")
        half_b = sum(o * d for o, d in zip(oc, direction))
        c = sum(o * o for o in oc) - self.radius * self.radius
        discriminant = half_b * half_b - a * c
        if discriminant < 0.0:
            return None
        sqrt_d = math.sqrt(discriminant)
        root = (-half_b - sqrt_d) / a
        if root <= 1e-4:
            root = (-half_b + sqrt_d) / a
            if root <= 1e-4:
                return None
        return root

sphere = Sphere((0.0, 0.0, 0.0), 1.0)
print(sphere.intersect_ray((0.0, 0.0, -3.0), (0.0, 0.0, 1.0)))  # 2.0
```

## 表格与进度条

### 默认表格

| 变量 | 含义 | 示例值 |
| --- | --- | --- |
| `center` | 球心坐标 | `(0, 0, 0)` |
| `radius` | 半径 | `1` |
| `origin` | 射线起点 | `(0, 0, -3)` |

### 全宽居中表格

在表格上方写 `> [!blank|wideTable centerAlign]`，给表格的每一行加上引用符号。

> [!blank|wideTable centerAlign]
>
> | 射线方向 | 最小正参数 | 结果 |
> | :---: | :---: | :---: |
> | `(0, 0, 1)` | `2.0` | 命中 |
> | `(0, 0, -1)` | `None` | 未命中 |
> | `(1, 0, 0)` | `None` | 未命中 |

### 进度条与折叠详情

调整 `value` 和 `max` 查看进度变化。这里用三组练习数据展示配色。

- 草图 <progress value="2" max="8"></progress> `2 / 8`
- 试算 <progress class="yellow" value="5" max="8"></progress> `5 / 8`
- 校对 <progress class="hot" value="8" max="8"></progress> `8 / 8`

<details><summary>展开查看折叠块的写法</summary><p>用 <code>details</code> 包住补充说明，把始终可见的标题放进 <code>summary</code>。</p></details>
