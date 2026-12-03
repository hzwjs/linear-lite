import { beforeEach, describe, expect, it } from 'vitest'
import { useTheme } from './useTheme'

describe('useTheme', () => {
  beforeEach(() => {
    window.localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.style.colorScheme = ''
  })

  it('supports system, light, and dark modes and persists to localStorage', () => {
    const { setThemeMode, toggleTheme, themeMode, resolvedTheme, isDark } = useTheme()

    setThemeMode('system')
    expect(themeMode.value).toBe('system')
    expect(window.localStorage.getItem('linear-lite.theme')).toBe('system')
    expect(document.documentElement.dataset.theme).toBe(resolvedTheme.value)

    setThemeMode('light')
    expect(resolvedTheme.value).toBe('light')
    expect(isDark.value).toBe(false)
    expect(document.documentElement.dataset.theme).toBe('light')

    toggleTheme()
    expect(themeMode.value).toBe('dark')
    expect(resolvedTheme.value).toBe('dark')
    expect(isDark.value).toBe(true)
    expect(document.documentElement.dataset.theme).toBe('dark')

    toggleTheme()
    expect(themeMode.value).toBe('system')
    expect(window.localStorage.getItem('linear-lite.theme')).toBe('system')
  })
})
