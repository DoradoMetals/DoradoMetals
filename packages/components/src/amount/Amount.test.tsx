import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import * as React from 'react'

import { Amount, type AmountTag } from './Amount'
import { expectNoAxeViolations } from '../test/axe'

const TAG_RAMP: Array<[AmountTag, string]> = [
  ['display', 'display'],
  ['stat-lg', 'stat-lg'],
  ['stat', 'stat'],
  ['stat-sm', 'stat-sm'],
  ['stat-xs', 'stat-xs'],
  ['stat-2xs', 'stat-2xs'],
  ['body', 'text-body'],
  ['small', 'text-small'],
  ['micro', 'micro'],
]

describe('Amount', () => {
  it('formats as USD at two decimals by default, and axe finds nothing', async () => {
    const { container } = render(<Amount value={2411.2} />)
    const el = container.firstElementChild!
    expect(el.textContent).toContain('$2,411.20')
    await expectNoAxeViolations(container)
  })

  it('accepts a format override for non-currency figures', () => {
    const { container } = render(
      <Amount value={0.9999} format={{ style: 'percent', minimumFractionDigits: 2 }} />
    )
    expect(container.firstElementChild!.textContent).toContain('99.99%')
  })

  it('always carries tabular-nums, with or without a format override', () => {
    const { container: withDefault } = render(<Amount value={2411.2} />)
    expect(withDefault.firstElementChild!.className).toContain('tabular-nums')

    const { container: withOverride } = render(
      <Amount value={12} format={{ style: 'decimal' }} className="text-destructive" />
    )
    expect(withOverride.firstElementChild!.className).toContain('tabular-nums')
    expect(withOverride.firstElementChild!.className).toContain('text-destructive')
  })

  it('renders one bare inline element with no wrapper and no layout classes', () => {
    const { container } = render(<Amount value={2411.2} />)
    expect(container.children.length).toBe(1)
    const el = container.firstElementChild!
    expect(el.tagName.toLowerCase()).not.toBe('div')
    expect(el.className).not.toMatch(/\b(flex|grid|block|inline-block|inline-flex)\b/)
  })

  it('sets no size or colour class, so it inherits from its container', () => {
    const { container } = render(<Amount value={2411.2} />)
    const el = container.firstElementChild!
    expect(el.className).not.toMatch(/\btext-(display|h[1-6]|body|small|micro|stat|stat-sm)\b/)
    expect(el.className).not.toMatch(/\btext-(foreground|muted-foreground|success|destructive)\b/)
  })

  it.each(TAG_RAMP)(
    'tag=%s carries the %s ramp token (612:12 Tag variant, all nine)',
    (tag, token) => {
      const { container } = render(<Amount value={2411.2} tag={tag} />)
      expect(container.firstElementChild!.className.split(' ')).toContain(token)
    }
  )

  // Spot header review, difference 1 (docs/waves/staging-fixes-2026-12-13.md item 25). The Library
  // Amount (612:12) draws every Tag with the line height of its text style: Stat-xs 956:6 is 28
  // (24px x 1.15 = 27.6), Stat-sm 612:6 is 35 (30px x 1.15 = 34.5), Body 24, Small 19.5, Micro 17.4.
  // NumberFlow draws more: its host line box is --number-flow-char-height (default 1em) plus
  // 4 x round(--number-flow-mask-height / 2, 1px) of padding (default mask 0.25em). Measured in
  // headless Chromium on 2026-12-13, today versus the two variables below:
  //   stat-xs 24px: 36.00 vs 27.59   stat-sm 30px: 46.00 vs 34.50   stat-sm 28px: 44.00 vs 32.20
  //   body 15px lh 1.6: 23.00 vs 24.00   small 13px lh 1.5: 21.00 vs 19.50   micro 12px lh 1.45: 20.00 vs 17.41
  // The mask is the soft fade at the top and bottom of a rolling digit; with a mask height of 0 the
  // padding is 0 and the char height IS the line box. The char height is the ramp's own line height,
  // so the box follows the type token on mobile and desktop alike.
  const LINE_BOX: Array<[AmountTag, string]> = [
    ['display', 'display'],
    ['stat-lg', 'stat-lg'],
    ['stat', 'stat'],
    ['stat-sm', 'stat-sm'],
    ['stat-xs', 'stat-xs'],
    ['stat-2xs', 'stat-2xs'],
    ['body', 'body'],
    ['small', 'small'],
    ['micro', 'micro'],
  ]

  it.each(LINE_BOX)(
    'tag=%s draws the ramp line box, not the NumberFlow default (mask 0, char height = 1em x the --text-%s line height)',
    (tag, name) => {
      const { container } = render(<Amount value={2411.2} tag={tag} />)
      const tokens = container.firstElementChild!.className.split(' ')
      expect(tokens).toContain('[--number-flow-mask-height:0px]')
      expect(tokens).toContain(
        `[--number-flow-char-height:calc(1em*var(--text-${name}--line-height))]`
      )
    }
  )
})
