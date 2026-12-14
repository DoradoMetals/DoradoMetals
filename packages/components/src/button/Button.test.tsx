import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as React from 'react'

import { ArrowLeft } from '@dorado/icons'
import { Button, buttonVariants, type ButtonIntent } from './Button'
import { cn } from '../cn'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../menu/Menu'
import { expectNoAxeViolations } from '../test/axe'

const rendered = (props: Parameters<typeof buttonVariants>[0]) =>
  cn(buttonVariants(props)).split(' ')

const VARIANTS = ['primary', 'secondary', 'tertiary', 'subtle'] as const
const INTENTS = ['neutral', 'success', 'danger', 'warning', 'info'] as const
const TEXT_SIZES = ['xs', 'sm', 'default', 'lg', 'xl'] as const
const ICON_SIZES = ['icon', 'iconSm', 'iconXs', 'iconInline'] as const

// A border class of any kind: border, border-0, border-2, border-x, border-border,
// border-transparent, hover:border-primary. `[&_svg]:...` styles the icon inside, not the button.
// No variant carries one: Figma draws no variant with a border box, so even `border-0` is dead code.
const borderClasses = (tokens: string[]) =>
  tokens.filter((token) => !token.startsWith('[&') && /(^|:)border(-|$)/.test(token))

// The base class list, exactly. Every variant, intent and size starts from it.
const BASE =
  'relative cursor-pointer inline-flex items-center justify-center whitespace-nowrap rounded-lg font-medium transition-[color,background-color,opacity] hover:opacity-85 focus-ring disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0'

const HUE = {
  neutral: 'border',
  success: 'success',
  danger: 'destructive',
  warning: 'warning',
  info: 'info',
} as const

// A 1 px stroke drawn INSIDE the box, in the intent's hue: Tailwind v4 `inset-ring` with
// `inset-ring-<hue>`, or a 1 px inset shadow in that hue. It adds nothing to the box.
const insideStroke = (tokens: string[], intent: ButtonIntent) => {
  const hue = HUE[intent]
  const ring =
    (tokens.includes('inset-ring') || tokens.includes('inset-ring-1')) &&
    tokens.includes(`inset-ring-${hue}`)
  const shadow = tokens.some(
    (token) => token.startsWith('shadow-[inset_0_0_0_1px') && token.includes(hue)
  )
  return ring || shadow
}

const PADDING = /^p[xytrbl]?-/
const paddingOf = (tokens: string[]) => tokens.filter((token) => PADDING.test(token)).sort()

describe('the Button is the drawing at 25:510', () => {
  it('the pill is dead: every button is rounded-lg, the theme radius', () => {
    const c = rendered({})
    expect(c).toContain('rounded-lg')
    expect(c).not.toContain('rounded-full')
  })

  it('tertiary carries no box: no padding, no border, no margin trick', () => {
    const c = rendered({ variant: 'tertiary' })
    expect(c).not.toContain('px-sm')
    expect(borderClasses(c)).toEqual([])
    expect(c).not.toContain('-mx-2')
    expect(c).not.toContain('px-md')
    expect(c).toContain('text-subtle')
  })

  it('hover is opacity for every variant, and NOTHING else', () => {
    for (const variant of ['primary', 'secondary', 'tertiary'] as const) {
      const c = rendered({ variant })
      expect(c).toContain('hover:opacity-85')
      expect(c.join(' ')).not.toMatch(/hover:(underline|bg-|text-|border-)/)
    }
  })

  it('a hued secondary outlines in its hue, inside its box - and hover adds NO fill (opacity law)', () => {
    const c = rendered({ variant: 'secondary', intent: 'danger' })
    expect(insideStroke(c, 'danger')).toBe(true)
    expect(c).toContain('text-destructive')
    expect(c).not.toContain('hover:bg-destructive')
    expect(c).toContain('hover:opacity-85')
  })

  it('every size keeps BOTH its font size and its variant colour', () => {
    const bare = rendered({})
    expect(bare).toContain('text-small')
    expect(bare).toContain('text-primary-foreground')
    expect(bare).toContain('bg-primary')

    expect(rendered({ size: 'xs' })).toContain('text-micro')
    expect(rendered({ size: 'xl' })).toContain('text-body')
  })

  it('the default is primary/neutral/default - it restyles zero unswept call sites', () => {
    expect(rendered({})).toEqual(
      rendered({ variant: 'primary', intent: 'neutral', size: 'default' })
    )
  })

  // What every variant, intent and size shares is the base. It has no border, no border-color in
  // the transition, no pointer-events-none and no `disabled:hover:opacity-50`: the CSS already
  // holds a disabled button at 0.5, because `disabled:opacity-50` sorts after `hover:opacity-85`.
  it('the base class list is exactly the final one', () => {
    const all = VARIANTS.flatMap((variant) =>
      INTENTS.flatMap((intent) =>
        [...TEXT_SIZES, ...ICON_SIZES].map((size) => rendered({ variant, intent, size }))
      )
    )
    const shared = all[0]!.filter((token) => all.every((tokens) => tokens.includes(token)))
    expect([...shared].sort()).toEqual(BASE.split(' ').sort())
  })
})

describe('rendered Button', () => {
  it('is a real button with an accessible name, and axe finds nothing', async () => {
    const { getByRole, container } = render(<Button>Save changes</Button>)
    const btn = getByRole('button', { name: 'Save changes' }) as HTMLButtonElement
    expect(btn.tagName).toBe('BUTTON')
    await expectNoAxeViolations(container)
  })

  it('disabled is the attribute, not a class costume', () => {
    const { getByRole } = render(<Button disabled>Nope</Button>)
    expect((getByRole('button') as HTMLButtonElement).disabled).toBe(true)
  })

  it('type, icon and gap all tier with the size (25:510, 2026-10-09)', () => {
    const tier = {
      sm: { text: 'text-micro', icon: '[&_svg]:size-3.5', gap: 'gap-2xs' },
      default: { text: 'text-small', icon: '[&_svg]:size-4', gap: 'gap-2xs-plus' },
      lg: { text: 'text-body', icon: '[&_svg]:size-5', gap: 'gap-xs' },
    } as const
    for (const [size, want] of Object.entries(tier)) {
      const c = rendered({ size: size as keyof typeof tier })
      expect(c).toContain(want.text)
      expect(c).toContain(want.icon)
      expect(c).toContain(want.gap)
    }
  })

  it('no flat icon size survives in the base', () => {
    const sm = rendered({ size: 'sm' })
    expect(sm).not.toContain('[&_svg]:size-4')
  })

  it('the icon gap scales by size - 2xs/SM, 2xs-plus/Default, xs/LG - same for every variant (25:510, 2026-10-09)', () => {
    const gapBySize = { sm: 'gap-2xs', default: 'gap-2xs-plus', lg: 'gap-xs' } as const
    for (const variant of ['primary', 'secondary', 'tertiary'] as const) {
      for (const size of ['sm', 'default', 'lg'] as const) {
        expect(rendered({ variant, size })).toContain(gapBySize[size])
      }
    }
  })

  it('primary/secondary bind height to the control tokens; tertiary carries none (25:510, 2026-10-09)', () => {
    expect(rendered({ variant: 'primary', size: 'sm' })).toContain('min-h-(--control-sm)')
    expect(rendered({ variant: 'primary', size: 'default' })).toContain('min-h-(--control-md)')
    expect(rendered({ variant: 'primary', size: 'lg' })).toContain('min-h-(--control-lg)')
    expect(rendered({ variant: 'tertiary', size: 'sm' })).toContain('min-h-0')
    expect(rendered({ variant: 'tertiary', size: 'default' })).toContain('min-h-0')
    expect(rendered({ variant: 'tertiary', size: 'lg' })).toContain('min-h-0')
  })

  it('tertiary neutral is the one place the library uses subtle', () => {
    expect(rendered({ variant: 'tertiary' })).toContain('text-subtle')
    expect(rendered({ variant: 'tertiary', intent: 'danger' })).toContain('text-destructive')
    expect(rendered({ variant: 'secondary' })).not.toContain('text-subtle')
  })

  it('icon-only sizes match Icon Button 457:75: box 28/32/40, glyph 16/16/20 (iconXs/iconSm/icon)', () => {
    expect(rendered({ size: 'iconXs' })).toContain('size-7')
    expect(rendered({ size: 'iconXs' })).toContain('[&_svg]:size-4')
    expect(rendered({ size: 'iconSm' })).toContain('size-(--control-sm)')
    expect(rendered({ size: 'iconSm' })).toContain('[&_svg]:size-4')
    expect(rendered({ size: 'icon' })).toContain('size-(--control-md)')
    expect(rendered({ size: 'icon' })).toContain('[&_svg]:size-5')
  })

  it('icon stroke weight is scale-true, 2 x (size/24), for every icon tier', () => {
    const { container: sm } = render(
      <Button size="sm" icon={ArrowLeft}>
        Go
      </Button>
    )
    const { container: def } = render(<Button icon={ArrowLeft}>Go</Button>)
    const { container: lg } = render(
      <Button size="lg" icon={ArrowLeft}>
        Go
      </Button>
    )
    expect(sm.querySelector('svg')?.getAttribute('stroke-width')).toBe(String((2 * 14) / 24))
    expect(def.querySelector('svg')?.getAttribute('stroke-width')).toBe(String((2 * 16) / 24))
    expect(lg.querySelector('svg')?.getAttribute('stroke-width')).toBe(String((2 * 20) / 24))
  })

  it('iconXs glyph is 16px, matching Icon Button SM (457:75), not 14', () => {
    const { container } = render(<Button size="iconXs" icon={ArrowLeft} aria-label="Back" />)
    expect(container.querySelector('svg')?.getAttribute('stroke-width')).toBe(String((2 * 16) / 24))
  })

  it('iconStrokeWidth overrides the size-scaled stroke', () => {
    const { container } = render(
      <Button size="sm" icon={ArrowLeft} iconSize={14} iconStrokeWidth={2}>
        Back
      </Button>
    )
    expect(container.querySelector('svg')?.getAttribute('stroke-width')).toBe('2')
  })
})

describe('Icon Button Variant=Subtle (457:75, 1155:2..1155:21)', () => {
  it('is muted (placeholder) at rest and takes the tertiary look on hover, with no box', () => {
    const { getByRole } = render(
      <Button variant="subtle" size="iconSm" aria-label="Attach">
        <svg />
      </Button>
    )
    const button = getByRole('button', { name: 'Attach' })
    expect(button.className).toContain('text-placeholder')
    expect(button.className).toContain('hover:text-subtle')
    expect(borderClasses(Array.from(button.classList))).toEqual([])
    expect(button.className).toContain('bg-transparent')
    expect(button.className).toContain('size-auto')
  })

  it('keeps the icon swap: any glyph passes through', () => {
    const { container } = render(
      <Button variant="subtle" size="iconSm" aria-label="Attach">
        <svg data-testid="glyph" className="lucide-paperclip" />
      </Button>
    )
    expect(container.querySelector('svg.lucide-paperclip')).toBeTruthy()
  })
})

// Item 24 (Jacob, 2026-12-13): "I think it should just match figma personally", and for the
// Secondary: "it should just match figma." Library Button 25:510 and Icon Button 457:75 draw
// Primary with no stroke and Secondary with a 1 px stroke INSIDE the frame (Tertiary and Subtle
// have none), so Primary and Secondary of one size are the same box: 95 x 40 at Default for one
// label, 118 x 40 for "New order" with its icon. A CSS border adds to the box (120 today), so
// no variant carries no border class of any kind; the Secondary draws its stroke inside the box.
describe('no Button variant carries a border class, as in Figma 25:510 (item 24)', () => {
  it('no Primary, in any intent or size, carries no border class of any kind', () => {
    for (const intent of INTENTS) {
      for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
        expect(
          borderClasses(rendered({ variant: 'primary', intent, size })),
          `${intent} ${size}`
        ).toEqual([])
      }
    }
  })

  it('the default button (Primary, neutral, default size) carries no border width class', () => {
    expect(borderClasses(rendered({}))).toEqual([])
  })

  it('Tertiary and Subtle, which Figma also draws without a stroke, carry no border class either', () => {
    for (const variant of ['tertiary', 'subtle'] as const) {
      for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
        expect(borderClasses(rendered({ variant, size })), `${variant} ${size}`).toEqual([])
      }
    }
  })

  it('no Secondary, in any intent or size, carries no border class of any kind either', () => {
    for (const intent of INTENTS) {
      for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
        expect(
          borderClasses(rendered({ variant: 'secondary', intent, size })),
          `${intent} ${size}`
        ).toEqual([])
      }
    }
  })

  it('Primary keeps its fill and its padding: only the stroke goes', () => {
    expect(rendered({ variant: 'primary' })).toContain('bg-primary')
    expect(rendered({ variant: 'primary', size: 'sm' })).toContain('px-sm')
    expect(rendered({ variant: 'primary', size: 'default' })).toContain('px-md')
    expect(rendered({ variant: 'primary', size: 'lg' })).toContain('px-lg')
  })
})

describe('the Secondary button draws its 1 px stroke inside the box (item 24)', () => {
  const text = {
    neutral: 'text-foreground',
    success: 'text-success',
    danger: 'text-destructive',
    warning: 'text-warning',
    info: 'text-info',
  } as const

  it('every Secondary has an inside 1 px stroke in its hue, in every intent and size', () => {
    for (const intent of INTENTS) {
      for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
        const tokens = rendered({ variant: 'secondary', intent, size })
        expect(insideStroke(tokens, intent), `${intent} ${size}`).toBe(true)
        expect(tokens, `${intent} ${size}`).toContain(text[intent])
      }
    }
  })

  it('the stroke does not replace the focus ring: Secondary keeps focus-ring in every intent and size', () => {
    for (const intent of INTENTS) {
      for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
        expect(rendered({ variant: 'secondary', intent, size }), `${intent} ${size}`).toContain(
          'focus-ring'
        )
      }
    }
  })

  it('the rendered Secondary carries both the inside stroke and the focus ring', () => {
    const { getByRole } = render(<Button variant="secondary">Cancel</Button>)
    const tokens = Array.from(getByRole('button', { name: 'Cancel' }).classList)
    expect(insideStroke(tokens, 'neutral')).toBe(true)
    expect(tokens).toContain('focus-ring')
    expect(borderClasses(tokens)).toEqual([])
  })
})

describe('Primary and Secondary of one size are the same box (item 24)', () => {
  const pad = {
    xs: 'px-2.5',
    sm: 'px-sm',
    default: 'px-md',
    lg: 'px-lg',
    xl: 'px-10',
  } as const

  const marker = {
    xs: 'h-7',
    sm: 'min-h-(--control-sm)',
    default: 'min-h-(--control-md)',
    lg: 'min-h-(--control-lg)',
    xl: 'h-12',
    icon: 'size-(--control-md)',
    iconSm: 'size-(--control-sm)',
    iconXs: 'size-7',
    iconInline: 'size-4',
  } as const

  it('they carry the same padding tokens, in every intent and size', () => {
    for (const intent of INTENTS) {
      for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
        expect(
          paddingOf(rendered({ variant: 'secondary', intent, size })),
          `${intent} ${size}`
        ).toEqual(paddingOf(rendered({ variant: 'primary', intent, size })))
      }
    }
  })

  it('the text sizes pad 10, 12, 16, 24 and 40 px, as Figma does, for both', () => {
    for (const variant of ['primary', 'secondary'] as const) {
      for (const size of TEXT_SIZES) {
        expect(rendered({ variant, size }), `${variant} ${size}`).toContain(pad[size])
      }
    }
  })

  it('they carry the same height marker, and the same icon box, in every intent and size', () => {
    for (const intent of INTENTS) {
      for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
        const primary = rendered({ variant: 'primary', intent, size })
        const secondary = rendered({ variant: 'secondary', intent, size })
        expect(primary, `primary ${intent} ${size}`).toContain(marker[size])
        expect(secondary, `secondary ${intent} ${size}`).toContain(marker[size])
      }
    }
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled" (the disabled delete icon button
// in the Lots card). The base carries `cursor-pointer disabled:pointer-events-none`. With
// pointer-events off the element never receives the pointer, so the cursor of whatever lies
// beneath shows and a `cursor-not-allowed` rule could never apply. A disabled button therefore
// carries `disabled:cursor-not-allowed` and no `pointer-events-none`; the native `disabled`
// attribute is what stops the click.
describe('a disabled Button shows the not-allowed cursor', () => {
  // `[&_svg]:pointer-events-none` styles the icon inside the button and is not the button's own.
  const ownPointerOff = (tokens: string[]) =>
    tokens.filter((token) => !token.startsWith('[&') && /(^|:)pointer-events-none$/.test(token))

  it('every variant, intent and size carries disabled:cursor-not-allowed', () => {
    for (const variant of VARIANTS) {
      for (const intent of INTENTS) {
        for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
          expect(rendered({ variant, intent, size }), `${variant} ${intent} ${size}`).toContain(
            'disabled:cursor-not-allowed'
          )
        }
      }
    }
  })

  it('no variant switches pointer events off on the button itself, so the cursor rule can apply', () => {
    for (const variant of VARIANTS) {
      for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
        expect(ownPointerOff(rendered({ variant, size })), `${variant} ${size}`).toEqual([])
      }
    }
  })

  it('a disabled button still dims, as in Figma State=Disabled', () => {
    expect(rendered({})).toContain('disabled:opacity-50')
  })

  it('an enabled button keeps the pointer cursor, in every variant and size', () => {
    for (const variant of VARIANTS) {
      for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
        expect(rendered({ variant, size }), `${variant} ${size}`).toContain('cursor-pointer')
      }
    }
  })

  it('a disabled icon button is natively disabled and takes no click', () => {
    const onClick = vi.fn()
    const { getByRole } = render(
      <Button
        variant="secondary"
        intent="danger"
        size="iconSm"
        aria-label="Remove lots"
        disabled
        onClick={onClick}
      >
        <ArrowLeft aria-hidden />
      </Button>
    )
    const button = getByRole('button', { name: 'Remove lots' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('the rendered disabled icon button carries the cursor class and no pointer-events-none', () => {
    const { getByRole } = render(
      <Button variant="secondary" intent="danger" size="iconSm" aria-label="Remove lots" disabled>
        <ArrowLeft aria-hidden />
      </Button>
    )
    const tokens = Array.from(getByRole('button', { name: 'Remove lots' }).classList)
    expect(tokens).toContain('disabled:cursor-not-allowed')
    expect(ownPointerOff(tokens)).toEqual([])
  })
})

// With pointer events back on, a disabled button is hovered and pressed. It must not change its
// look: every hover: or active: class names the guard that restores the resting value of the
// same property, and a new hover: or active: class fails here until it has one.
describe('a disabled Button keeps its look on hover and active', () => {
  const GUARD: Record<string, string> = {
    'hover:opacity-85': 'disabled:opacity-50',
    'hover:text-subtle': 'disabled:hover:text-placeholder',
  }
  const stateful = (tokens: string[]) => tokens.filter((token) => /^(hover|active):/.test(token))

  it('every hover: and active: class has its disabled: guard, in every variant, intent and size', () => {
    for (const variant of VARIANTS) {
      for (const intent of INTENTS) {
        for (const size of [...TEXT_SIZES, ...ICON_SIZES]) {
          const tokens = rendered({ variant, intent, size })
          for (const token of stateful(tokens)) {
            expect(GUARD[token], `${variant} ${intent} ${size}: ${token}`).toBeDefined()
            expect(tokens, `${variant} ${intent} ${size}: ${token}`).toContain(GUARD[token])
          }
        }
      }
    }
  })

  it('the guards are exercised: every variant has hover:opacity-85 and Subtle also has hover:text-subtle', () => {
    for (const variant of VARIANTS) {
      expect(stateful(rendered({ variant }))).toContain('hover:opacity-85')
    }
    expect(stateful(rendered({ variant: 'subtle' }))).toContain('hover:text-subtle')
  })

  it('the rendered disabled Subtle icon button carries its guards', () => {
    const { getByRole } = render(
      <Button variant="subtle" size="iconSm" aria-label="Attach" disabled>
        <ArrowLeft aria-hidden />
      </Button>
    )
    const tokens = Array.from(getByRole('button', { name: 'Attach' }).classList)
    expect(tokens).toContain('disabled:opacity-50')
    expect(tokens).not.toContain('disabled:hover:opacity-50')
    expect(tokens).toContain('disabled:hover:text-placeholder')
  })
})

// Radix DropdownMenu opens on `pointerdown` and reads only its own `disabled` prop, and React
// blocks no pointer event on a disabled button. With pointer events on (the Button no longer
// carries `pointer-events-none`), a disabled Button as `MenuTrigger asChild` would open the menu.
// So a disabled Button passes no onPointerDown to what wraps it.
describe('a disabled Button passes no pointer-down to a wrapper', () => {
  const menu = (disabled: boolean) =>
    render(
      <Menu>
        <MenuTrigger asChild>
          <Button disabled={disabled}>Actions</Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem>Edit</MenuItem>
        </MenuContent>
      </Menu>
    )

  it('as a MenuTrigger (asChild) it stays closed after a pointer-down and after a click', () => {
    const { getByRole, queryByRole } = menu(true)
    const trigger = getByRole('button', { name: 'Actions' })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    expect(queryByRole('menu')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(trigger)
    expect(queryByRole('menu')).toBeNull()
  })

  it('control: the same trigger, enabled, opens the menu on pointer-down', () => {
    const { getByRole } = menu(false)
    fireEvent.pointerDown(getByRole('button', { name: 'Actions' }), { button: 0, ctrlKey: false })
    expect(getByRole('menu')).toBeTruthy()
  })

  it('a disabled Button never calls an onPointerDown it was given; an enabled one does', () => {
    const onPointerDown = vi.fn()
    const { getByRole, rerender } = render(
      <Button disabled onPointerDown={onPointerDown}>
        Go
      </Button>
    )
    fireEvent.pointerDown(getByRole('button', { name: 'Go' }), { button: 0 })
    expect(onPointerDown).not.toHaveBeenCalled()
    rerender(<Button onPointerDown={onPointerDown}>Go</Button>)
    fireEvent.pointerDown(getByRole('button', { name: 'Go' }), { button: 0 })
    expect(onPointerDown).toHaveBeenCalledTimes(1)
  })
})

// docs/waves/disabled-cursor.md keeps one answer for every disabled control: a click on it does not
// reach a clickable parent. A native disabled button is sent no click at all, so none bubbles; the
// controls that are disabled by class only (Quantity Stepper, Link) must say the same by hand.
describe('a click on a disabled Button does not reach a clickable parent', () => {
  it('a disabled button inside a clickable parent leaves the parent alone; an enabled one reaches it', async () => {
    const onParent = vi.fn()
    const user = userEvent.setup()
    const { getByRole, rerender } = render(
      <div onClick={onParent}>
        <Button disabled>Go</Button>
      </div>
    )
    await user.click(getByRole('button', { name: 'Go' }))
    expect(onParent).not.toHaveBeenCalled()
    rerender(
      <div onClick={onParent}>
        <Button>Go</Button>
      </div>
    )
    await user.click(getByRole('button', { name: 'Go' }))
    expect(onParent).toHaveBeenCalledTimes(1)
  })
})
