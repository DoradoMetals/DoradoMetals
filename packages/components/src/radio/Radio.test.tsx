import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as React from 'react'

import { Radio, RadioGroup, RadioOption } from './Radio'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectNotAllowedCursor } from '../test/disabledClasses'

describe('Radio', () => {
  it('is a real radio group that selects on click, and axe finds nothing', async () => {
    const onValueChange = vi.fn()
    const { getByRole, getAllByRole, container } = render(
      <RadioGroup onValueChange={onValueChange} aria-label="Purity">
        <Radio value="14k" aria-label="14 Karat" />
        <Radio value="18k" aria-label="18 Karat" />
      </RadioGroup>
    )
    const radios = getAllByRole('radio')
    expect(radios).toHaveLength(2)
    expect(radios[0].getAttribute('aria-checked')).toBe('false')
    fireEvent.click(getByRole('radio', { name: '18 Karat' }))
    expect(onValueChange).toHaveBeenCalledWith('18k')
    await expectNoAxeViolations(container)
  })

  it('disabled is real', () => {
    const { getByRole } = render(
      <RadioGroup aria-label="Purity">
        <Radio value="14k" aria-label="x" disabled />
      </RadioGroup>
    )
    expect((getByRole('radio') as HTMLButtonElement).disabled).toBe(true)
  })

  it("rest state matches the drawing's own border and fill, and is a circle", () => {
    const { getByRole } = render(
      <RadioGroup aria-label="Purity">
        <Radio value="14k" aria-label="x" />
      </RadioGroup>
    )
    const radio = getByRole('radio')
    expect(radio.className).toMatch(/\bborder-border\b/)
    expect(radio.className).toMatch(/\bbg-card\b/)
    expect(radio.className).toMatch(/\brounded-full\b/)
  })

  it('selected fills the whole control with primary, with a small primary-foreground dot (15:27, 2026-10-10)', () => {
    const { getByRole } = render(
      <RadioGroup value="14k" aria-label="Purity">
        <Radio value="14k" aria-label="x" />
      </RadioGroup>
    )
    const radio = getByRole('radio')
    expect(radio.className).toMatch(/data-\[state=checked\]:border-primary/)
    expect(radio.className).toMatch(/data-\[state=checked\]:bg-primary/)
    const dot = radio.querySelector('span') as HTMLElement
    expect(dot.className).toContain('size-1.5')
    expect(dot.className).toContain('bg-primary-foreground')
    expect(dot.className).not.toContain('size-2')
  })

  it('disabled unselected keeps its own surface and fades to 50% (15:27, 2026-09-05)', () => {
    const { getByRole } = render(
      <RadioGroup aria-label="Purity">
        <Radio value="14k" aria-label="x" disabled />
      </RadioGroup>
    )
    const radio = getByRole('radio')
    expect(radio.className).toContain('bg-card')
    expect(radio.className).toMatch(/disabled:opacity-50/)
    expect(radio.className).not.toMatch(/disabled:data-\[state=unchecked\]:bg-muted/)
  })
})

describe('RadioOption', () => {
  it('is a real radio that selects on click anywhere in the option, and axe finds nothing', async () => {
    const onValueChange = vi.fn()
    const { getByText, getByRole, container } = render(
      <RadioGroup onValueChange={onValueChange} aria-label="Package" className="flex gap-2">
        <RadioOption value="grams" variant="tile">
          Grams
        </RadioOption>
        <RadioOption value="ounces" variant="tile">
          Ounces
        </RadioOption>
      </RadioGroup>
    )
    fireEvent.click(getByText('Ounces'))
    expect(onValueChange).toHaveBeenCalledWith('ounces')
    expect(getByRole('radio', { name: 'Ounces' }).getAttribute('aria-checked')).toBe('true')
    await expectNoAxeViolations(container)
  })

  it('card shows its indicator by default; tile, chip and segment do not', () => {
    const { container: cardContainer } = render(
      <RadioGroup aria-label="x">
        <RadioOption value="a" variant="card">
          Card
        </RadioOption>
      </RadioGroup>
    )
    expect(cardContainer.querySelectorAll('[aria-hidden]').length).toBe(1)

    const { container: tileContainer } = render(
      <RadioGroup aria-label="x">
        <RadioOption value="a" variant="tile">
          Tile
        </RadioOption>
      </RadioGroup>
    )
    expect(tileContainer.querySelectorAll('[aria-hidden]').length).toBe(0)

    const { container: chipContainer } = render(
      <RadioGroup aria-label="x">
        <RadioOption value="a" variant="chip">
          Chip
        </RadioOption>
      </RadioGroup>
    )
    expect(chipContainer.querySelectorAll('[aria-hidden]').length).toBe(0)

    const { container: segmentContainer } = render(
      <RadioGroup aria-label="x">
        <RadioOption value="a" variant="segment">
          Segment
        </RadioOption>
      </RadioGroup>
    )
    expect(segmentContainer.querySelectorAll('[aria-hidden]').length).toBe(0)
  })

  it('showRadio overrides the per-variant default', () => {
    const { container } = render(
      <RadioGroup aria-label="x">
        <RadioOption value="a" variant="tile" showRadio>
          Tile
        </RadioOption>
      </RadioGroup>
    )
    expect(container.querySelectorAll('[aria-hidden]').length).toBe(1)
  })

  it('disabled option is inert and dimmed, not styled away', () => {
    const { getByRole } = render(
      <RadioGroup aria-label="x">
        <RadioOption value="a" variant="tile" disabled>
          Tile
        </RadioOption>
      </RadioGroup>
    )
    const option = getByRole('radio') as HTMLButtonElement
    expect(option.disabled).toBe(true)
    expect(option.className).toMatch(/disabled:opacity-50/)
  })

  it('segment rest state is a flat muted fill, not a bordered card', () => {
    const { getByRole } = render(
      <RadioGroup aria-label="x">
        <RadioOption value="a" variant="segment">
          Segment
        </RadioOption>
      </RadioGroup>
    )
    const option = getByRole('radio')
    expect(option.className).toMatch(/\bbg-muted\b/)
    expect(option.className).toMatch(/\bborder-transparent\b/)
  })

  it("segment reads selection like Tabs' boxed trigger — fill and a neutral border, never a primary ring", () => {
    const { getByRole } = render(
      <RadioGroup value="a" aria-label="x">
        <RadioOption value="a" variant="segment">
          Segment
        </RadioOption>
      </RadioGroup>
    )
    const option = getByRole('radio')
    expect(option.className).toMatch(/data-\[state=checked\]:bg-card/)
    expect(option.className).toMatch(/data-\[state=checked\]:border-border\b/)
    expect(option.className).toMatch(/data-\[state=checked\]:text-foreground/)
    expect(option.className).not.toMatch(/data-\[state=checked\]:border-primary/)
    expect(option.className).not.toMatch(/data-\[state=checked\]:border-\[1\.5px\]/)
  })

  it('segment selects on click and axe finds nothing', async () => {
    const onValueChange = vi.fn()
    const { getByText, getByRole, container } = render(
      <RadioGroup onValueChange={onValueChange} aria-label="View" className="flex gap-1">
        <RadioOption value="grid" variant="segment">
          Grid
        </RadioOption>
        <RadioOption value="list" variant="segment">
          List
        </RadioOption>
      </RadioGroup>
    )
    fireEvent.click(getByText('List'))
    expect(onValueChange).toHaveBeenCalledWith('list')
    expect(getByRole('radio', { name: 'List' }).getAttribute('aria-checked')).toBe('true')
    await expectNoAxeViolations(container)
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A disabled Radio
// and a disabled RadioOption already carry `disabled:cursor-not-allowed`. They also carried hover
// classes a disabled control did not shed: the border and ground of the unchecked ring, the checked
// opacity, the option's own border and ground, the tile's text, and the drawn ring inside a card
// option (`group-hover:`, which follows the option's hover). A disabled control does not change on
// hover.
describe('a disabled Radio shows the not-allowed cursor and keeps its look on hover', () => {
  const radio = (value: string | undefined) =>
    render(
      <RadioGroup aria-label="Purity" value={value}>
        <Radio value="14k" aria-label="14 Karat" disabled />
      </RadioGroup>
    )

  it('carries disabled:cursor-not-allowed and no own pointer-events-none, unchecked or checked', () => {
    for (const value of [undefined, '14k']) {
      const { getByRole, unmount } = radio(value)
      expectNotAllowedCursor(
        Array.from(getByRole('radio').classList),
        'disabled:cursor-not-allowed',
        `radio ${value ?? 'unchecked'}`
      )
      unmount()
    }
  })

  it('does not change on hover, unchecked or checked', () => {
    for (const value of [undefined, '14k']) {
      const { getByRole, unmount } = radio(value)
      expectNoHoverLook(Array.from(getByRole('radio').classList), `radio ${value ?? 'unchecked'}`)
      unmount()
    }
  })

  // The exact tokens: a guard turned inside out (`disabled:data-[state=unchecked]:hover:bg-accent`)
  // also ends in `hover:bg-accent`.
  it('an enabled radio still lights on hover', () => {
    const { getByRole } = render(
      <RadioGroup aria-label="Purity">
        <Radio value="14k" aria-label="14 Karat" />
      </RadioGroup>
    )
    const tokens = Array.from(getByRole('radio').classList)
    expect(tokens).toContain('enabled:data-[state=unchecked]:hover:bg-accent')
    expect(tokens).toContain('enabled:data-[state=unchecked]:hover:border-border-strong')
    expect(tokens).toContain('enabled:data-[state=checked]:hover:opacity-85')
  })

  it('a pointer press, a click and a key press choose nothing', async () => {
    const onValueChange = vi.fn()
    const user = userEvent.setup()
    const { getByRole } = render(
      <RadioGroup aria-label="Purity" onValueChange={onValueChange}>
        <Radio value="14k" aria-label="14 Karat" disabled />
      </RadioGroup>
    )
    const item = getByRole('radio')
    await user.pointer({ keys: '[MouseLeft>]', target: item })
    await user.pointer({ keys: '[/MouseLeft]', target: item })
    await user.click(item)
    await user.tab()
    await user.keyboard('{ }{Enter}{ArrowDown}')
    expect(onValueChange).not.toHaveBeenCalled()
    expect(item.getAttribute('aria-checked')).toBe('false')
  })
})

// The same rule for the option (card, tile, chip, segment), which also draws its own ring.
describe('a disabled RadioOption shows the not-allowed cursor and keeps its look on hover', () => {
  const variants = ['card', 'tile', 'chip', 'segment'] as const
  const option = (variant: (typeof variants)[number], value: string | undefined) =>
    render(
      <RadioGroup aria-label="Purity" value={value}>
        <RadioOption value="a" variant={variant} showRadio disabled>
          Option
        </RadioOption>
      </RadioGroup>
    )

  it('every variant carries disabled:cursor-not-allowed and no own pointer-events-none', () => {
    for (const variant of variants) {
      const { getByRole, unmount } = option(variant, undefined)
      expectNotAllowedCursor(
        Array.from(getByRole('radio').classList),
        'disabled:cursor-not-allowed',
        variant
      )
      unmount()
    }
  })

  it('every variant, unchecked or checked, does not change on hover', () => {
    for (const variant of variants) {
      for (const value of [undefined, 'a']) {
        const { getByRole, unmount } = option(variant, value)
        expectNoHoverLook(
          Array.from(getByRole('radio').classList),
          `${variant} ${value ?? 'unchecked'}`
        )
        unmount()
      }
    }
  })

  it('the drawn ring inside a disabled option does not change on hover, unchecked or checked', () => {
    for (const variant of variants) {
      for (const value of [undefined, 'a']) {
        const { getByRole, unmount } = option(variant, value)
        const ring = getByRole('radio').querySelector('span[aria-hidden]') as HTMLElement
        expectNoHoverLook(Array.from(ring.classList), `${variant} ring ${value ?? 'unchecked'}`)
        unmount()
      }
    }
  })

  // The exact tokens: a guard turned inside out (`disabled:hover:bg-accent`) also ends in
  // `hover:bg-accent`.
  it('an enabled option still lights on hover', () => {
    const { getByRole } = render(
      <RadioGroup aria-label="Purity">
        <RadioOption value="a" variant="tile">
          Option
        </RadioOption>
      </RadioGroup>
    )
    const tokens = Array.from(getByRole('radio').classList)
    expect(tokens).toContain('enabled:hover:bg-accent')
    expect(tokens).toContain('enabled:hover:text-foreground')
    expect(tokens).toContain('enabled:data-[state=unchecked]:hover:border-border-strong')
    expect(tokens).toContain('enabled:data-[state=checked]:hover:bg-accent')
  })

  it('the drawn ring inside an enabled option still lights on hover', () => {
    const { getByRole } = render(
      <RadioGroup aria-label="Purity">
        <RadioOption value="a">Option</RadioOption>
      </RadioGroup>
    )
    const ring = Array.from(getByRole('radio').querySelector('span[aria-hidden]')!.classList)
    expect(ring).toContain('group-enabled:group-data-[state=unchecked]:group-hover:bg-accent')
    expect(ring).toContain(
      'group-enabled:group-data-[state=unchecked]:group-hover:border-border-strong'
    )
  })

  it('a pointer press and a click choose nothing', async () => {
    const onValueChange = vi.fn()
    const user = userEvent.setup()
    const { getByRole } = render(
      <RadioGroup aria-label="Purity" onValueChange={onValueChange}>
        <RadioOption value="a" disabled>
          Option
        </RadioOption>
      </RadioGroup>
    )
    const item = getByRole('radio')
    await user.pointer({ keys: '[MouseLeft>]', target: item })
    await user.pointer({ keys: '[/MouseLeft]', target: item })
    await user.click(item)
    expect(onValueChange).not.toHaveBeenCalled()
  })
})
