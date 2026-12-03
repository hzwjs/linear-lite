---
version: 3.0
name: Linear Lite Calibrated (Sage V3)
themeMode: light-primary-with-dark-switch
description: "Calibrated V3 dual-theme workspace. Fixes WCAG AA contrast (#468344 primary button with >4.5:1 white text; split fill vs ink status tokens), removes green sidebar active tint in favor of neutral #EAECEB / rgba(255,255,255,0.08) to eliminate semantic clash with Done green, replaces pastel rainbow tag backgrounds with clean white/transparent bordered pills + a 6px semantic dot, and aligns Light (#F9FAF9) and Dark (#101211) surface color temperature."

colors:
  # Light Mode (Primary Default — WCAG AA + Neutral Restraint)
  primary: "#468344"
  on-primary: "#FFFFFF"
  primary-hover: "#386B36"
  primary-subtle: "#EDF5EC"
  primary-border: "#C8DEC6"

  canvas: "#FFFFFF"
  surface-sidebar: "#F9FAF9"
  surface-subtle: "#F3F5F4"
  surface-hover: "#ECEFEE"
  surface-active: "#EAECEB"
  surface-elevated: "#FFFFFF"

  ink-primary: "#111827"
  ink-secondary: "#4B5563"
  ink-muted: "#6B7280"
  ink-faint: "#9CA3AF"

  border-subtle: "#ECEFED"
  border-default: "#E3E7E4"
  border-strong: "#CFD5D1"

  # Split Fill (icons/bars) vs Ink (text) for WCAG AA compliance
  status-todo: "#6B7280"
  status-in-progress-fill: "#3B82F6"
  status-in-progress-ink: "#1D4ED8"
  status-in-progress-bg: "#EEF6FF"
  status-in-review-fill: "#F59E2B"
  status-in-review-ink: "#B45309"
  status-in-review-bg: "#FFF9EB"
  status-done-fill: "#22C55E"
  status-done-ink: "#15803D"
  status-done-bg: "#E6FFF1"
  semantic-danger: "#DC2626"
  semantic-danger-bg: "#FEF2F2"

  # Dark Mode (Warm-Neutral Ink #101211 + Optical Step-Up)
  dark-primary: "#86B97D"
  dark-on-primary: "#122613"
  dark-primary-hover: "#A8CBA0"
  dark-primary-subtle: "rgba(134, 185, 125, 0.14)"
  dark-primary-border: "rgba(134, 185, 125, 0.28)"
  dark-canvas: "#101211"
  dark-surface-sidebar: "#151816"
  dark-surface-subtle: "#1A1E1C"
  dark-surface-hover: "rgba(255, 255, 255, 0.05)"
  dark-surface-active: "rgba(255, 255, 255, 0.08)"
  dark-surface-elevated: "#181C1A"
  dark-ink-primary: "#F2F4F3"
  dark-ink-secondary: "#A3ACA6"
  dark-ink-muted: "#727B75"
  dark-border-subtle: "rgba(255, 255, 255, 0.06)"
  dark-border-default: "rgba(255, 255, 255, 0.09)"
  dark-border-strong: "rgba(255, 255, 255, 0.16)"
  dark-status-in-progress-fill: "#60A5FA"
  dark-status-in-progress-ink: "#93C5FD"
  dark-status-in-progress-bg: "rgba(96, 165, 250, 0.14)"
  dark-status-in-review-fill: "#FFC464"
  dark-status-in-review-ink: "#FFD28A"
  dark-status-in-review-bg: "rgba(255, 196, 100, 0.14)"
  dark-status-done-fill: "#4DE880"
  dark-status-done-ink: "#B6F7D4"
  dark-status-done-bg: "rgba(77, 232, 128, 0.14)"
  dark-semantic-danger: "#F87171"
  dark-semantic-danger-bg: "rgba(248, 113, 113, 0.14)"
---

# Linear Lite 设计系统规范（V3 · 校准定稿版）

1. **中性克制导航**：侧边栏激活项采用纯粹中性灰（浅色 `#EAECEB` / 深色 `rgba(255,255,255,0.08)`），绝不涂绿底，避免与「已完成」语义混淆。
2. **标签去彩底**：所有标签采用白/透底 + `1px` 细边框 + `6px` 语义色圆点 + 中性次级文字，消除右侧彩虹噪音。
3. **对比度合规与双阶拆分**：浅色主按钮 `#468344` + `#FFFFFF`（>4.5:1），深色主按钮 `#86B97D` + `#122613`（6.67:1）；状态图形色（fill）与文字色（ink）独立定义。
4. **单层 48px 顶栏**：左侧为项目上下文 + 范围分段器 + `1px` 竖分割线 + 高频主按钮 `+ 新建任务`；右侧仅保留筛选、显示与视图分段器，不在右上角重复用户头像。
5. **昼夜色温统一**：浅色 `#FFFFFF` / `#F9FAF9` 与深色 `#101211` / `#151816` 保持自然一致的微暖中性色温过渡。
