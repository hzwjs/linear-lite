/** 是否包含 CJK 字符（用于中文名取“名”即后两字） */
function hasCjk(str: string): boolean {
  return /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/.test(str)
}

/**
 * 无 avatar_url 时用姓名生成 initials（最多 2 个字符）。
 * 空或 'Unassigned' 返回 '—'；有空格取两词首字母；无空格：中文取后 2 字（志文），英文取前 2 字母。
 */
export function getInitials(name: string): string {
  const trimmed = name.trim()
  if (!trimmed || trimmed === 'Unassigned') return '—'
  const parts = trimmed.split(/\s+/)
  if (parts.length >= 2) {
    const first = parts[0]?.[0] ?? ''
    const second = parts[1]?.[0] ?? ''
    return (first + second).toUpperCase()
  }
  if (trimmed.length < 2) return trimmed
  if (hasCjk(trimmed)) return trimmed.slice(-2)
  return trimmed.slice(0, 2).toUpperCase()
}

export interface AvatarToneSpec {
  id: number
  light: { background: string; color: string }
  dark: { background: string; color: string }
  style: { background: string; color: string }
}

/**
 * 8 组 Nordic Frost 冰雾矿物低饱和头像色阶（深浅双模式通过 CSS 变量自动切换）：
 * 浅色采用近冰白低纯度雾底 + 深矿岩字（对比度 ≥ 6.5:1）；
 * 深色采用深海磨砂底 + 柔亮矿岩字（对比度 ≥ 6.5:1），消除高饱和彩点割裂感。
 */
export const AVATAR_TONES: readonly AvatarToneSpec[] = Object.freeze([
  { id: 0, light: { background: '#eaf2fb', color: '#2b4566' }, dark: { background: '#1b293b', color: '#a8c7e8' }, style: { background: 'var(--avatar-tone-0-bg)', color: 'var(--avatar-tone-0-fg)' } },
  { id: 1, light: { background: '#e7f3f2', color: '#264e4d' }, dark: { background: '#182b2d', color: '#9ad0cd' }, style: { background: 'var(--avatar-tone-1-bg)', color: 'var(--avatar-tone-1-fg)' } },
  { id: 2, light: { background: '#eceff9', color: '#37416b' }, dark: { background: '#1f253a', color: '#b4c0eb' }, style: { background: 'var(--avatar-tone-2-bg)', color: 'var(--avatar-tone-2-fg)' } },
  { id: 3, light: { background: '#edf2f7', color: '#334155' }, dark: { background: '#1f2937', color: '#cbd5e1' }, style: { background: 'var(--avatar-tone-3-bg)', color: 'var(--avatar-tone-3-fg)' } },
  { id: 4, light: { background: '#ebf3ee', color: '#2f503e' }, dark: { background: '#1a2b24', color: '#a3cfb6' }, style: { background: 'var(--avatar-tone-4-bg)', color: 'var(--avatar-tone-4-fg)' } },
  { id: 5, light: { background: '#f1eef7', color: '#4d3d66' }, dark: { background: '#262136', color: '#c6b6e3' }, style: { background: 'var(--avatar-tone-5-bg)', color: 'var(--avatar-tone-5-fg)' } },
  { id: 6, light: { background: '#f4f1ea', color: '#574b38' }, dark: { background: '#2a261f', color: '#d9ccb6' }, style: { background: 'var(--avatar-tone-6-bg)', color: 'var(--avatar-tone-6-fg)' } },
  { id: 7, light: { background: '#f5eef0', color: '#663d48' }, dark: { background: '#2d2126', color: '#deb8c2' }, style: { background: 'var(--avatar-tone-7-bg)', color: 'var(--avatar-tone-7-fg)' } }
])

/** 空用户名（归一化后）固定使用槽位 0，保证稳定兜底 */
const EMPTY_USERNAME_PALETTE_INDEX = 0

/** FNV-1a 32-bit，跨运行稳定 */
function fnv1a32(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/**
 * 映射前归一化：trim → 小写 → Unicode NFKC（全角等折叠）。
 * 与 `getAvatarColorByUsername` 共用，单测锁定行为以免后续漂移。
 */
export function normalizeUsernameForAvatar(username: string): string {
  return username.trim().toLowerCase().normalize('NFKC')
}

/**
 * 按 **username** 生成稳定 fallback 头像背景与前景色（主入口）。
 * 返回 CSS 变量引用，确保深浅双模式切换时实时适配。
 */
export function getAvatarColorByUsername(username: string): { background: string; color: string } {
  const key = normalizeUsernameForAvatar(username)
  if (!key) {
    return AVATAR_TONES[EMPTY_USERNAME_PALETTE_INDEX]!.style
  }
  const idx = fnv1a32(key) % AVATAR_TONES.length
  return AVATAR_TONES[idx]!.style
}

/**
 * 按 userId 的映射入口（与 username 映射独立）。
 */
export function getAvatarColor(userId: number): { background: string; color: string } {
  const id = Number.isFinite(userId) ? Math.max(0, Math.floor(userId)) : 0
  const idx = fnv1a32(`\0legacy-uid:${id}`) % AVATAR_TONES.length
  return AVATAR_TONES[idx]!.style
}
