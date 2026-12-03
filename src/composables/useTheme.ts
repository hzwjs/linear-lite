import { computed, ref } from 'vue'

export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

const THEME_STORAGE_KEY = 'linear-lite.theme'

const themeMode = ref<ThemeMode>('system')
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

function applyResolvedTheme(resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = resolved
  document.documentElement.style.colorScheme = resolved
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
  const resolved: ResolvedTheme =
    themeMode.value === 'system'
      ? systemPrefersDark.value
        ? 'dark'
        : 'light'
      : themeMode.value
  applyResolvedTheme(resolved)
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

  return {
    themeMode,
    resolvedTheme,
    isDark,
    setThemeMode,
    toggleTheme
  }
}
