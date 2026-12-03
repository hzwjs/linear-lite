import { computed, ref } from 'vue'

export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'
export type ThemeColor = 'sage' | 'blue' | 'mint' | 'amber' | 'meadow'

export interface ThemeColorPreset {
  id: ThemeColor
  labelZh: string
  labelEn: string
  swatchLight: string
  swatchDark: string
}

export const THEME_COLOR_PRESETS: readonly ThemeColorPreset[] = Object.freeze([
  { id: 'sage', labelZh: '鼠尾草绿', labelEn: 'Sage Green', swatchLight: '#468344', swatchDark: '#86B97D' },
  { id: 'blue', labelZh: '清透天蓝', labelEn: 'Baby Blue', swatchLight: '#2563EB', swatchDark: '#60A5FA' },
  { id: 'mint', labelZh: '薄荷清风', labelEn: 'Mint Breeze', swatchLight: '#15803D', swatchDark: '#4DE880' },
  { id: 'amber', labelZh: '琥珀微光', labelEn: 'Amber Glow', swatchLight: '#B45309', swatchDark: '#FFC464' },
  { id: 'meadow', labelZh: '柔和草甸', labelEn: 'Sage Meadow', swatchLight: '#527D54', swatchDark: '#AFCFA8' }
])

const THEME_STORAGE_KEY = 'linear-lite.theme'
const THEME_COLOR_STORAGE_KEY = 'linear-lite.themeColor'
const VALID_THEME_COLORS = new Set<ThemeColor>(THEME_COLOR_PRESETS.map((item) => item.id))

const themeMode = ref<ThemeMode>('system')
const themeColor = ref<ThemeColor>('sage')
const systemPrefersDark = ref(false)
let initialized = false

function readStoredThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system'
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      return stored
    }
  } catch {
    // 隐私模式或存储受限时静默回退跟随系统
  }
  return 'system'
}

function readStoredThemeColor(): ThemeColor {
  if (typeof window === 'undefined') return 'sage'
  try {
    const stored = window.localStorage.getItem(THEME_COLOR_STORAGE_KEY) as ThemeColor | null
    if (stored && VALID_THEME_COLORS.has(stored)) {
      return stored
    }
  } catch {
    // 忽略读取异常
  }
  return 'sage'
}

function applyResolvedTheme(resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = resolved
  document.documentElement.style.colorScheme = resolved
}

function applyThemeColor(color: ThemeColor) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.themeColor = color
}

export function initTheme() {
  if (initialized) return
  initialized = true
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    systemPrefersDark.value = media.matches
    const handleChange = (event: MediaQueryListEvent) => {
      systemPrefersDark.value = event.matches
      if (themeMode.value === 'system') {
        applyResolvedTheme(event.matches ? 'dark' : 'light')
      }
    }
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleChange)
    }
  }
  themeMode.value = readStoredThemeMode()
  themeColor.value = readStoredThemeColor()
  const resolved: ResolvedTheme =
    themeMode.value === 'system'
      ? systemPrefersDark.value
        ? 'dark'
        : 'light'
      : themeMode.value
  applyResolvedTheme(resolved)
  applyThemeColor(themeColor.value)
}

export function useTheme() {
  initTheme()

  const resolvedTheme = computed<ResolvedTheme>(() => {
    if (themeMode.value === 'system') {
      return systemPrefersDark.value ? 'dark' : 'light'
    }
    return themeMode.value
  })

  const isDark = computed(() => resolvedTheme.value === 'dark')

  function setThemeMode(mode: ThemeMode) {
    themeMode.value = mode
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, mode)
      } catch {
        // 忽略本地存储写入异常
      }
    }
    applyResolvedTheme(resolvedTheme.value)
  }

  function toggleTheme() {
    // 三态循环：跟随系统 -> 浅色 -> 深色 -> 跟随系统
    if (themeMode.value === 'system') {
      setThemeMode(isDark.value ? 'light' : 'dark')
      return
    }
    if (themeMode.value === 'light') {
      setThemeMode('dark')
      return
    }
    setThemeMode('system')
  }

  function setThemeColor(color: ThemeColor) {
    if (!VALID_THEME_COLORS.has(color)) return
    themeColor.value = color
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(THEME_COLOR_STORAGE_KEY, color)
      } catch {
        // 忽略本地存储写入异常
      }
    }
    applyThemeColor(color)
  }

  return {
    themeMode,
    themeColor,
    resolvedTheme,
    isDark,
    setThemeMode,
    toggleTheme,
    setThemeColor
  }
}
