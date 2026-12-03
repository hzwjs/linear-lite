import { describe, expect, it } from 'vitest'
import {
  AVATAR_TONES,
  getInitials,
  getAvatarColor,
  getAvatarColorByUsername,
  normalizeUsernameForAvatar
} from './avatar'

describe('getInitials', () => {
  it("'John Doe' → 'JD'", () => {
    expect(getInitials('John Doe')).toBe('JD')
  })

  it("'黄志文' → '志文'（中文取后两字）", () => {
    expect(getInitials('黄志文')).toBe('志文')
  })

  it("'张三' → '张三'（两字不变）", () => {
    expect(getInitials('张三')).toBe('张三')
  })

  it("'Alice' → 'AL'", () => {
    expect(getInitials('Alice')).toBe('AL')
  })

  it("'A' → 'A'", () => {
    expect(getInitials('A')).toBe('A')
  })

  it("'Unassigned' → '—'", () => {
    expect(getInitials('Unassigned')).toBe('—')
  })

  it("'' → '—'", () => {
    expect(getInitials('')).toBe('—')
  })
})

function channelToLinear(c: number): number {
  const x = c / 255
  return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
}

function relativeLuminance(hex: string): number {
  const r = channelToLinear(parseInt(hex.slice(1, 3), 16))
  const g = channelToLinear(parseInt(hex.slice(3, 5), 16))
  const b = channelToLinear(parseInt(hex.slice(5, 7), 16))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground)
  const backgroundLuminance = relativeLuminance(background)
  const lighter = Math.max(foregroundLuminance, backgroundLuminance)
  const darker = Math.min(foregroundLuminance, backgroundLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}

describe('getAvatarColorByUsername', () => {
  it('same username returns same theme-aware token pair', () => {
    const a = getAvatarColorByUsername('黄志文')
    const b = getAvatarColorByUsername('黄志文')
    expect(a).toEqual(b)
    expect(a.background).toMatch(/^var\(--avatar-tone-\d+-bg\)$/)
    expect(a.color).toMatch(/^var\(--avatar-tone-\d+-fg\)$/)
  })

  it('trim and case do not change mapping', () => {
    expect(getAvatarColorByUsername('  Alice  ')).toEqual(getAvatarColorByUsername('alice'))
    expect(getAvatarColorByUsername('Bob')).toEqual(getAvatarColorByUsername('BOB'))
  })

  it('NFKC normalizes fullwidth Latin to halfwidth for stable hash', () => {
    const full = getAvatarColorByUsername('\uff21lice')
    const half = getAvatarColorByUsername('Alice')
    expect(full).toEqual(half)
  })

  it('empty string uses fixed slot 0', () => {
    expect(getAvatarColorByUsername('')).toEqual(AVATAR_TONES[0]!.style)
    expect(getAvatarColorByUsername('   ')).toEqual(AVATAR_TONES[0]!.style)
  })

  it('all light and dark mineral tones pass WCAG AA contrast (>= 4.5:1)', () => {
    expect(AVATAR_TONES.length).toBe(8)
    for (const tone of AVATAR_TONES) {
      expect(contrastRatio(tone.light.color, tone.light.background)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(tone.dark.color, tone.dark.background)).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('normalizeUsernameForAvatar', () => {
  it('matches getAvatarColorByUsername keying', () => {
    const u = '  TeSt  '
    expect(normalizeUsernameForAvatar(u)).toBe('test')
  })
})

describe('getAvatarColor', () => {
  it('same userId returns same colors and maps to tone tokens', () => {
    const a = getAvatarColor(1)
    const b = getAvatarColor(1)
    expect(a).toEqual(b)
    expect(AVATAR_TONES.map((t) => t.style)).toContainEqual(a)
  })
})
