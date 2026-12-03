---
version: 4.0
name: Linear Lite Nordic Frost (V2 Mist)
themeMode: light-primary-with-dark-switch
description: "Nordic Frost / Tactile Mist dual-theme workspace. Replaces warm white + sage green with a 4-layer cool ice-mist surface system (#FAFCFE rail -> #EBF1F6 backdrop -> #DFE9F2 22px trays -> #FFFFFF elevated cards), deep obsidian-navy (#14182B) as the sole high-contrast focal anchor, concentric radii (6/8/12/16/22px), and a cool deep obsidian-mist dark mode."

colors:
  # Light Mode (Primary Default — Nordic Frost / Tactile Mist)
  primary: "#14182B"
  on-primary: "#FFFFFF"
  primary-hover: "#232946"
  primary-subtle: "rgba(20, 24, 43, 0.07)"
  primary-border: "rgba(20, 24, 43, 0.16)"

  surface-rail: "#FAFCFE"
  canvas: "#EBF1F6"
  surface-tray: "#DFE9F2"
  surface-subtle: "#DFE9F2"
  surface-chip: "#D5E0EB"
  surface-hover: "rgba(255, 255, 255, 0.58)"
  surface-active: "#E4EBF2"
  surface-elevated: "#FFFFFF"

  ink-primary: "#14182B"
  ink-secondary: "#475569"
  ink-muted: "#64748B"
  ink-faint: "#94A3B8"

  border-subtle: "rgba(15, 23, 42, 0.06)"
  border-default: "#D0DCE8"
  border-strong: "#B8C8D9"
  border-specular: "rgba(255, 255, 255, 0.88)"

  # Semantic Status (Restrained fine-stroke fill vs WCAG AA ink)
  status-todo: "#64748B"
  status-in-progress-fill: "#3B82F6"
  status-in-progress-ink: "#1D4ED8"
  status-in-progress-bg: "#EEF6FF"
  status-in-review-fill: "#D97706"
  status-in-review-ink: "#B45309"
  status-in-review-bg: "#FFF9EB"
  status-done-fill: "#16A34A"
  status-done-ink: "#15803D"
  status-done-bg: "#ECFDF3"
  semantic-danger: "#DC2626"
  semantic-danger-bg: "#FEF2F2"

  # Dark Mode (Cool Obsidian Mist)
  dark-primary: "#E8EFF7"
  dark-on-primary: "#0F1420"
  dark-primary-hover: "#FFFFFF"
  dark-primary-subtle: "rgba(232, 239, 247, 0.12)"
  dark-primary-border: "rgba(232, 239, 247, 0.24)"
  dark-surface-rail: "#0F141D"
  dark-canvas: "#0B0F17"
  dark-surface-tray: "#121824"
  dark-surface-subtle: "#121824"
  dark-surface-chip: "rgba(226, 236, 248, 0.12)"
  dark-surface-hover: "rgba(226, 236, 248, 0.06)"
  dark-surface-active: "rgba(226, 236, 248, 0.11)"
  dark-surface-elevated: "#192231"
  dark-ink-primary: "#EDF2F8"
  dark-ink-secondary: "#9BA8BC"
  dark-ink-muted: "#6E7D93"
  dark-border-subtle: "rgba(226, 236, 248, 0.07)"
  dark-border-default: "rgba(226, 236, 248, 0.12)"
  dark-border-strong: "rgba(226, 236, 248, 0.20)"
  dark-border-specular: "rgba(226, 236, 248, 0.10)"
  dark-status-in-progress-fill: "#60A5FA"
  dark-status-in-progress-ink: "#93C5FD"
  dark-status-in-progress-bg: "rgba(96, 165, 250, 0.14)"
  dark-status-in-review-fill: "#FBBF24"
  dark-status-in-review-ink: "#FDE68A"
  dark-status-in-review-bg: "rgba(251, 191, 36, 0.14)"
  dark-status-done-fill: "#4ADE80"
  dark-status-done-ink: "#BBF7D0"
  dark-status-done-bg: "rgba(74, 222, 128, 0.14)"
  dark-semantic-danger: "#F87171"
  dark-semantic-danger-bg: "rgba(248, 113, 113, 0.14)"
---

# Linear Lite 设计系统规范（V2 · 冰雾极简版）

1. **四层冷雾表面体系**：`#FAFCFE` 纯白图标轨 → `#EBF1F6` 冷雾底板 → `#DFE9F2` 大圆角功能托盘（`22px`）→ `#FFFFFF` 浮起触感卡片（`1px` 高光白边 + 柔弥散阴影），以表面层次与留白替代生硬 `1px` 网格线。
2. **单一深墨锚点**：全站以 `#14182B`（深色模式 `#E8EFF7`）作为唯一高对比主锚点，仅用于品牌标、主操作按钮、选中日期与强聚焦态；收敛移除多主题色切换，保留 `Light / Dark / System` 三态外观。
3. **同心圆角层级**：严格按 `6px / 8px / 12px / 16px / 22px` 五档同心圆角构建容器与胶囊关系。
4. **任务编号胶囊与克制语义**：编号与状态图标收拢为纯白微浮胶囊 `[状态圆环 + KEY]`；标签坚持白/透底 + `1px` 细边 + `6px` 语义圆点。
5. **轻量化透明顶栏**：`44px–48px` 透明顶栏直接铺于冷雾底板之上，无硬底边框，保持主内容区视觉主导地位。
