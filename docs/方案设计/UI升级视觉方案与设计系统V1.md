# Linear Lite UI 升级视觉方案与设计系统（V1）

> 设计规范源码：[DESIGN.md](../../DESIGN.md)
> Stitch 项目：`Linear Lite UI Upgrade`（`projects/4279260942543928850`）
> Stitch Design System：`assets/da03e0b1352a4d21b624d8ec3e512038`（Sage Nature 浅色为主 + 深色切换）

---

## 一、深浅模式独立色阶映射

| 色卡 / 语义 | 浅色模式（Light · 500–600 实色 + 50 空气浅底） | 深色模式（Dark · 400 亮阶 + 低透明彩底） |
| :--- | :--- | :--- |
| **Sage Green（主品牌色）** | 主按钮 `#52924F` (600) + 白字；Hover `#3F7A3D` | 主按钮 `#86B97D` (400) + 深森林字 `#142B15`；Hover `#A8CBA0` |
| **Sage Meadow（表面/激活）** | 侧栏 `#FAFDF9`、激活面 `#EBF5E8`、细边 `#E4ECE3` | 画布 `#0E1113`、侧栏 `#14181B`、激活面 `rgba(134,185,125,0.15)`、细边 `rgba(255,255,255,0.08)` |
| **Baby Blue（进行中）** | `#3B82F6` (500) / 浅底 `#EEF6FF` | `#60A5FA` (400) / 浅底 `rgba(96,165,250,0.14)` |
| **Mint Breeze（完成/成功）** | `#22C55E` (600) / 浅底 `#E6FFF1` | `#4DE880` (500) / 浅底 `rgba(77,232,128,0.14)` |
| **Amber Glow（审核中/提醒）** | `#F59E2B` (600) / 浅底 `#FFF9EB` | `#FFC464` (400) / 浅底 `rgba(255,196,100,0.14)` |
| **Danger（逾期/危险）** | `#DC2626` / 浅底 `#FEF2F2` | 柔和珊瑚红 `#F87171` / 浅底 `rgba(248,113,113,0.14)` |

---

## 二、Stitch 原生标杆效果图

### 1. 任务列表视图（浅色主主题）
- Stitch Screen：`projects/4279260942543928850/screens/12e950b0dded42b1bf9257a5dc93591c`

![浅色任务列表](assets/ui-upgrade/stitch-v2-01-list-light.png)

### 2. 任务看板视图（浅色主主题）
- Stitch Screen：`projects/4279260942543928850/screens/673340d381f4446a9978f0fffdf855ef`

![浅色看板](assets/ui-upgrade/stitch-v2-02-kanban-light.png)

### 3. 任务详情页（浅色主主题）
- Stitch Screen：`projects/4279260942543928850/screens/41c3b884dfd14c2eb2811bd6484b61e5`

![浅色任务详情](assets/ui-upgrade/stitch-v2-03-detail-light.png)

### 4. 任务列表视图（原生深色切换）
- Stitch Screen：`projects/4279260942543928850/screens/4ff4113f2dd742f8be9f2017d5325b7c`

![深色任务列表](assets/ui-upgrade/stitch-v2-04-list-dark.png)

---

## 三、分阶段重构实施路径

1. **阶段 1 · Token 与双主题底座**：重构 `src/style.css`（完整落盘 5 套色卡色阶与浅/深双套语义 Token、清理 12 个未定义变量与全局 `button` 侵入规则），在侧栏顶栏新增 Light / Dark / System 主题切换与持久化。
2. **阶段 2 · 基础 UI 原语层**：在 `src/components/ui/` 沉淀 `Button / Input / Modal / Popover / SegmentedControl / Badge / Avatar`，替换裸露的原生 `<select>` 与 `<input type="checkbox">`。
3. **阶段 3 · 核心视图逐页焕新**：依次改造「侧栏 + 单层顶栏 → 列表 & 看板 → 任务详情 → 弹窗/通知中心 → 文档 / 统计 / 设置 / Agent 接入」，全量通过编译、单测与真实浏览器视觉验收。
