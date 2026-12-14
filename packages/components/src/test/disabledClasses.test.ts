import { describe, expect, it } from 'vitest'

import {
  expectNoHoverLook,
  expectNoHoverLookWithin,
  expectNotAllowedCursor,
  expectNotAllowedEverywhere,
  ownPointerOff,
  parseToken,
  propertyOf,
  shownCursor,
  unguardedHover,
} from './disabledClasses'

// The disabled-cursor tests across the library lean on these checks. A check that cannot fail
// proves nothing, so each one is shown here to fire on the flaw it names and to stay quiet on the
// fix it accepts.
const dom = (html: string) => {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.append(host)
  return host
}

// Splitting a Tailwind token on its variants.
describe('parseToken', () => {
  it('splits on the colons outside brackets and parentheses only', () => {
    expect(parseToken('bg-card')).toEqual({ variants: [], utility: 'bg-card' })
    expect(parseToken('data-[state=unchecked]:hover:bg-accent')).toEqual({
      variants: ['data-[state=unchecked]', 'hover'],
      utility: 'bg-accent',
    })
    expect(parseToken('[&>tr:hover]:bg-highest')).toEqual({
      variants: ['[&>tr:hover]'],
      utility: 'bg-highest',
    })
    expect(parseToken('border-(length:--stroke-emphasis)').variants).toEqual([])
  })

  it('names the property a utility sets', () => {
    expect(propertyOf('bg-accent')).toBe('bg')
    expect(propertyOf('opacity-85')).toBe('opacity')
    expect(propertyOf('underline')).toBe('text-decoration-line')
    expect(propertyOf('no-underline')).toBe('text-decoration-line')
    expect(propertyOf('underline-offset-4')).toBe('underline-offset')
  })

  // One prefix, two properties: a size never undoes a colour, a width never undoes a colour.
  it('tells the text size and alignment from the text colour', () => {
    for (const size of ['text-small', 'text-micro', 'text-field', 'text-h5', 'text-sm', 'text-2xl'])
      expect(propertyOf(size), size).toBe('font-size')
    expect(propertyOf('text-(length:--text-small)')).toBe('font-size')
    expect(propertyOf('text-center')).toBe('text-align')
    for (const colour of ['text-foreground', 'text-muted-foreground', 'text-primary-foreground'])
      expect(propertyOf(colour), colour).toBe('color')
  })

  it('tells the border width and style from the border colour', () => {
    for (const width of ['border', 'border-2', 'border-b', 'border-(length:--stroke-emphasis)'])
      expect(propertyOf(width), width).toBe('border-width')
    expect(propertyOf('border-dashed')).toBe('border-style')
    for (const colour of ['border-border', 'border-border-strong', 'border-primary'])
      expect(propertyOf(colour), colour).toBe('border-color')
  })
})

// The own-pointer check the cursor tests share with the Button.
describe('ownPointerOff', () => {
  it('finds a bare or variant pointer-events-none and ignores the icon inside', () => {
    expect(ownPointerOff(['flex', 'pointer-events-none', 'disabled:pointer-events-none'])).toEqual([
      'pointer-events-none',
      'disabled:pointer-events-none',
    ])
    expect(ownPointerOff(['data-[disabled]:pointer-events-none'])).toHaveLength(1)
    expect(ownPointerOff(['[&_svg]:pointer-events-none', 'pointer-events-auto'])).toEqual([])
  })
})

// The hover guard rules: a variant that leaves the disabled state out, a restore of the resting
// value, a later-sorted bare disabled class.
describe('unguardedHover', () => {
  it('flags a bare hover class', () => {
    expect(unguardedHover(['hover:bg-accent', 'bg-card'])).toEqual(['hover:bg-accent'])
    expect(unguardedHover(['group-hover:bg-accent'])).toEqual(['group-hover:bg-accent'])
    expect(unguardedHover(['data-[state=unchecked]:hover:bg-accent'])).toHaveLength(1)
    expect(unguardedHover(['bg-card', 'disabled:opacity-50'])).toEqual([])
  })

  it('accepts an enabled: prefix, in every spelling', () => {
    expect(unguardedHover(['enabled:hover:bg-accent'])).toEqual([])
    expect(unguardedHover(['group-enabled:group-hover:bg-accent'])).toEqual([])
    expect(unguardedHover(['not-disabled:hover:bg-accent'])).toEqual([])
    expect(unguardedHover(['not-aria-disabled:hover:bg-accent'])).toEqual([])
    expect(unguardedHover(['not-data-[disabled]:hover:bg-accent'])).toEqual([])
  })

  it('accepts a disabled twin that restores the same property, and no other property', () => {
    expect(unguardedHover(['bg-card', 'hover:bg-accent', 'disabled:hover:bg-card'])).toEqual([])
    expect(unguardedHover(['bg-card', 'hover:bg-accent', 'data-[disabled]:hover:bg-card'])).toEqual(
      []
    )
    expect(
      unguardedHover(['no-underline', 'hover:underline', 'aria-disabled:hover:no-underline'])
    ).toEqual([])
    expect(
      unguardedHover(['bg-card', 'group-hover:bg-accent', 'group-disabled:group-hover:bg-card'])
    ).toEqual([])
    expect(
      unguardedHover([
        'bg-card',
        'text-muted-foreground',
        'hover:bg-accent',
        'disabled:hover:text-muted-foreground',
      ])
    ).toEqual(['hover:bg-accent'])
  })

  // A restore is a restore only when it sets the value the element shows at rest in that state.
  it('accepts a disabled hover token only when it restores the resting value of that state', () => {
    // At rest a disabled box is muted, so a hovered one going back to the card ground changes.
    // (`hover:bg-accent` itself loses to `disabled:bg-muted`, which sorts later.)
    expect(
      unguardedHover(['bg-card', 'disabled:bg-muted', 'hover:bg-accent', 'disabled:hover:bg-card'])
    ).toEqual(['disabled:hover:bg-card'])
    expect(
      unguardedHover(['bg-card', 'disabled:bg-muted', 'hover:bg-accent', 'disabled:hover:bg-muted'])
    ).toEqual([])
    // Nothing on the element says what the resting value is, so nothing proves the restore.
    expect(unguardedHover(['hover:bg-accent', 'disabled:hover:bg-card'])).toEqual([
      'hover:bg-accent',
      'disabled:hover:bg-card',
    ])
  })

  // The mutation that survived review: each `enabled:` turned into `disabled:` (and `not-…` into
  // the bare variant) is the hover look itself, spelled for the disabled state.
  it('reports an inverted guard: a hover look that applies only while disabled', () => {
    expect(unguardedHover(['disabled:hover:bg-accent'])).toEqual(['disabled:hover:bg-accent'])
    expect(unguardedHover(['bg-card', 'disabled:hover:bg-accent'])).toEqual([
      'disabled:hover:bg-accent',
    ])
    expect(unguardedHover(['data-[disabled]:hover:bg-accent'])).toEqual([
      'data-[disabled]:hover:bg-accent',
    ])
    expect(
      unguardedHover(['text-muted-foreground', 'data-[disabled]:hover:text-foreground'])
    ).toEqual(['data-[disabled]:hover:text-foreground'])
    expect(
      unguardedHover([
        'text-muted-foreground',
        'aria-disabled:hover:bg-accent',
        'aria-disabled:hover:text-foreground',
      ])
    ).toEqual(['aria-disabled:hover:bg-accent', 'aria-disabled:hover:text-foreground'])
    // The Checkbox, the Switch thumb and the RadioOption ring, inverted.
    expect(
      unguardedHover([
        'bg-card',
        'border-border',
        'disabled:opacity-50',
        'disabled:data-[state=unchecked]:hover:bg-accent',
        'disabled:data-[state=unchecked]:hover:border-border-strong',
        'disabled:data-[state=checked]:hover:opacity-85',
      ])
    ).toEqual([
      'disabled:data-[state=unchecked]:hover:bg-accent',
      'disabled:data-[state=unchecked]:hover:border-border-strong',
      'disabled:data-[state=checked]:hover:opacity-85',
    ])
    expect(
      unguardedHover([
        'data-[state=unchecked]:bg-muted-foreground',
        'group-disabled:data-[state=unchecked]:bg-border-strong',
        'group-disabled:data-[state=unchecked]:group-hover:bg-subtle',
      ])
    ).toEqual(['group-disabled:data-[state=unchecked]:group-hover:bg-subtle'])
    expect(
      unguardedHover([
        'border-border',
        'group-disabled:group-data-[state=unchecked]:group-hover:border-border-strong',
      ])
    ).toHaveLength(1)
    // A twin that does not restore guards nothing.
    expect(unguardedHover(['bg-card', 'hover:bg-accent', 'disabled:hover:bg-accent'])).toEqual([
      'hover:bg-accent',
      'disabled:hover:bg-accent',
    ])
  })

  it('does not let a size or a width stand in for a colour', () => {
    expect(unguardedHover(['hover:text-foreground', 'disabled:text-small'])).toEqual([
      'hover:text-foreground',
    ])
    expect(unguardedHover(['hover:border-primary', 'disabled:border'])).toEqual([
      'hover:border-primary',
    ])
    expect(unguardedHover(['hover:text-foreground', 'disabled:text-muted-foreground'])).toEqual([])
    expect(unguardedHover(['hover:border-primary', 'disabled:border-border'])).toEqual([])
  })

  it('accepts a bare disabled class of the same property, which sorts later and wins', () => {
    expect(unguardedHover(['hover:opacity-85', 'disabled:opacity-50'])).toEqual([])
    expect(unguardedHover(['hover:opacity-85', 'aria-disabled:opacity-50'])).toEqual([])
    expect(unguardedHover(['hover:bg-accent', 'data-[disabled]:bg-transparent'])).toEqual([])
    expect(unguardedHover(['hover:text-foreground', 'disabled:opacity-50'])).toEqual([
      'hover:text-foreground',
    ])
    // A bare opacity-50 has no variant and sorts before hover: it loses.
    expect(unguardedHover(['hover:opacity-85', 'opacity-50'])).toEqual(['hover:opacity-85'])
  })

  it('does not let a bare disabled class cover a compound hover class (higher specificity)', () => {
    expect(
      unguardedHover(['data-[state=checked]:hover:opacity-85', 'disabled:opacity-50'])
    ).toEqual(['data-[state=checked]:hover:opacity-85'])
    expect(
      unguardedHover([
        'disabled:opacity-50',
        'data-[state=checked]:hover:opacity-85',
        'disabled:data-[state=checked]:hover:opacity-50',
      ])
    ).toEqual([])
  })

  // A selector guards when it leaves the disabled state out, not when it merely names it.
  it('reads a selector as a guard only when it leaves the disabled state out', () => {
    expect(unguardedHover(['[&>tr:hover]:bg-highest'])).toEqual(['[&>tr:hover]:bg-highest'])
    for (const guarded of [
      '[&>tr:not([aria-disabled=true]):hover]:bg-highest',
      '[&>button:enabled:hover]:bg-primary',
      '[&:not([data-disabled])]:hover:bg-accent',
      '[&:not(:disabled)]:hover:bg-accent',
    ])
      expect(unguardedHover([guarded]), guarded).toEqual([])
    for (const named of [
      '[&>tr[aria-disabled=true]:hover]:bg-x',
      '[&:disabled]:hover:bg-accent',
      '[&[data-disabled]]:hover:bg-accent',
    ])
      expect(unguardedHover([named]), named).toEqual([named])
    expect(
      unguardedHover(['[&>tr:hover]:bg-highest', '[&>tr[aria-disabled=true]:hover]:bg-transparent'])
    ).toEqual(['[&>tr:hover]:bg-highest', '[&>tr[aria-disabled=true]:hover]:bg-transparent'])
  })
})

// What the pointer sees over a part of a disabled control, read from classes.
describe('shownCursor', () => {
  it('reads the cursor the element and its ancestors carry', () => {
    const host = dom(
      '<div id="a" class="cursor-not-allowed"><span id="b"><i id="c"></i></span></div>'
    )
    const root = host.querySelector('#a')!
    expect(shownCursor(root, root)).toBe('cursor-not-allowed')
    expect(shownCursor(host.querySelector('#c')!, root)).toBe('cursor-not-allowed')
    host.remove()
  })

  it('lets a state variant win only when it holds for the element', () => {
    const host = dom(
      '<div id="r" class="cursor-pointer">' +
        '<button id="off" disabled class="cursor-pointer disabled:cursor-not-allowed"></button>' +
        '<button id="on" class="cursor-pointer disabled:cursor-not-allowed"></button>' +
        '<div id="d" data-disabled class="cursor-pointer data-[disabled]:cursor-not-allowed"></div>' +
        '<div id="s" data-state="open" class="data-[state=closed]:cursor-not-allowed"></div>' +
        '</div>'
    )
    const root = host.querySelector('#r')!
    expect(shownCursor(host.querySelector('#off')!, root)).toBe('cursor-not-allowed')
    expect(shownCursor(host.querySelector('#on')!, root)).toBe('cursor-pointer')
    expect(shownCursor(host.querySelector('#d')!, root)).toBe('cursor-not-allowed')
    expect(shownCursor(host.querySelector('#s')!, root)).toBe('cursor-pointer')
    host.remove()
  })

  it('a pointer-events-none element and everything under it hand the pointer to its parent', () => {
    const host = dom(
      '<div id="r" class="cursor-not-allowed">' +
        '<div class="pointer-events-none"><button id="b" class="cursor-pointer"></button></div>' +
        '<div id="s" class="pointer-events-none"></div>' +
        '</div>'
    )
    const root = host.querySelector('#r')!
    expect(shownCursor(host.querySelector('#b')!, root)).toBe('cursor-not-allowed')
    expect(shownCursor(host.querySelector('#s')!, root)).toBe('cursor-not-allowed')
    host.remove()
  })

  it('a root that switches its own pointer events off shows nothing: the pointer falls through', () => {
    const host = dom(
      '<div id="r" class="cursor-not-allowed pointer-events-none"><button id="b" disabled class="disabled:cursor-not-allowed"></button></div>'
    )
    const root = host.querySelector('#r')!
    expect(shownCursor(root, root)).toBe('outside')
    expect(shownCursor(host.querySelector('#b')!, root)).toBe('outside')
    host.remove()
  })

  it('a button, input or label sets its own cursor, so the root cursor does not reach it', () => {
    const host = dom(
      '<div id="r" class="cursor-not-allowed"><button id="b"></button><input id="i"><label id="l"></label><a id="a" href="#x"></a><a id="n"></a><span id="s"></span></div>'
    )
    const root = host.querySelector('#r')!
    for (const id of ['#b', '#i', '#l', '#a'])
      expect(shownCursor(host.querySelector(id)!, root)).toBe('ua')
    expect(shownCursor(host.querySelector('#n')!, root)).toBe('cursor-not-allowed')
    expect(shownCursor(host.querySelector('#s')!, root)).toBe('cursor-not-allowed')
    host.remove()
  })

  it('reads a cursor or pointer-events class an ancestor aims at the element by selector', () => {
    const host = dom(
      '<table><tbody><tr><td id="on" class="[&>button]:cursor-not-allowed"><button id="b" class="cursor-pointer"></button></td>' +
        '<td id="off" class="[&>button]:pointer-events-none cursor-not-allowed"><button id="c" class="cursor-pointer"></button></td>' +
        '<td id="deep" class="[&_svg]:cursor-not-allowed"><span><svg id="s"></svg></span></td></tr></tbody></table>'
    )
    expect(shownCursor(host.querySelector('#b')!, host.querySelector('#b')!)).toBe(
      'cursor-not-allowed'
    )
    // The button's pointer events are off by its parent's selector, so the pointer lands on the cell.
    expect(shownCursor(host.querySelector('#c')!, host.querySelector('#c')!)).toBe('outside')
    expect(shownCursor(host.querySelector('#c')!, host.querySelector('#off')!)).toBe(
      'cursor-not-allowed'
    )
    expect(shownCursor(host.querySelector('#s')!, host.querySelector('#deep')!)).toBe(
      'cursor-not-allowed'
    )
    host.remove()
  })

  // An Input slot carries `[[data-disabled]>&]:pointer-events-none`: off while its wrapper is
  // disabled, so a caller's button in the slot hands the pointer to the wrapper.
  it('reads a parent-selector variant against the parent', () => {
    const host = dom(
      '<div id="r" data-disabled class="data-[disabled]:cursor-not-allowed">' +
        '<span class="[[data-disabled]>&]:pointer-events-none"><button id="b" class="cursor-pointer"></button></span></div>' +
        '<div id="e" class="cursor-text">' +
        '<span class="[[data-disabled]>&]:pointer-events-none"><button id="c" class="cursor-pointer"></button></span></div>'
    )
    expect(shownCursor(host.querySelector('#b')!, host.querySelector('#r')!)).toBe(
      'cursor-not-allowed'
    )
    expect(shownCursor(host.querySelector('#c')!, host.querySelector('#e')!)).toBe('cursor-pointer')
    host.remove()
  })

  // A field both disabled and read-only: the read-only cursor sorts later and wins unless it is
  // kept to the field that is not disabled.
  it('reads a not- state variant as the state turned around', () => {
    const both =
      'data-[disabled]:cursor-not-allowed not-data-[disabled]:data-[readonly]:cursor-default'
    const host = dom(
      `<div id="dr" data-disabled data-readonly class="${both}"></div>` +
        `<div id="ro" data-readonly class="${both}"></div>` +
        '<div id="flaw" data-disabled data-readonly class="data-[disabled]:cursor-not-allowed data-[readonly]:cursor-default"></div>'
    )
    const at = (id: string) => host.querySelector(id)!
    expect(shownCursor(at('#dr'), at('#dr'))).toBe('cursor-not-allowed')
    expect(shownCursor(at('#ro'), at('#ro'))).toBe('cursor-default')
    expect(shownCursor(at('#flaw'), at('#flaw'))).toBe('cursor-default')
    host.remove()
  })

  it('an element with no cursor class anywhere on the way up reports inherited', () => {
    const host = dom('<div id="r"><span id="s"></span></div>')
    expect(shownCursor(host.querySelector('#s')!, host.querySelector('#r')!)).toBe('inherited')
    host.remove()
  })
})

// The assertions the tests call.
describe('the expect helpers', () => {
  it('expectNotAllowedCursor fails on a missing cursor class and on an own pointer-events-none', () => {
    expect(() =>
      expectNotAllowedCursor(['disabled:cursor-not-allowed'], 'disabled:cursor-not-allowed')
    ).not.toThrow()
    expect(() =>
      expectNotAllowedCursor(['cursor-pointer'], 'disabled:cursor-not-allowed')
    ).toThrow()
    expect(() =>
      expectNotAllowedCursor(
        ['disabled:cursor-not-allowed', 'disabled:pointer-events-none'],
        'disabled:cursor-not-allowed'
      )
    ).toThrow()
    expect(() =>
      expectNotAllowedCursor(
        ['disabled:cursor-not-allowed', '[&_svg]:pointer-events-none'],
        'disabled:cursor-not-allowed'
      )
    ).not.toThrow()
  })

  it('expectNoHoverLook fails on an unguarded hover class', () => {
    expect(() => expectNoHoverLook(['hover:bg-accent'])).toThrow()
    expect(() => expectNoHoverLook(['enabled:hover:bg-accent'])).not.toThrow()
  })

  it('expectNoHoverLookWithin checks every part that takes the pointer and skips the ones that do not', () => {
    const lit = dom('<div id="r"><button class="hover:bg-accent"></button></div>')
    expect(() => expectNoHoverLookWithin(lit.querySelector('#r')!)).toThrow()
    lit.remove()
    const guarded = dom('<div id="r"><button class="enabled:hover:bg-accent"></button></div>')
    expect(() => expectNoHoverLookWithin(guarded.querySelector('#r')!)).not.toThrow()
    guarded.remove()
    // A child, or a grandchild, under an element with pointer events off is never hovered.
    const through = dom(
      '<div id="r"><div class="pointer-events-none"><button class="hover:bg-accent"><i class="hover:bg-accent"></i></button></div></div>'
    )
    expect(() => expectNoHoverLookWithin(through.querySelector('#r')!)).not.toThrow()
    through.remove()
    // The root is always checked, even with pointer events off: that is the cursor test's flaw to report.
    const hidden = dom('<div id="r" class="pointer-events-none hover:bg-accent"></div>')
    expect(() => expectNoHoverLookWithin(hidden.querySelector('#r')!)).toThrow()
    hidden.remove()
  })

  it('expectNotAllowedEverywhere fails on any part that shows another cursor', () => {
    const good = dom(
      '<div id="r" class="cursor-not-allowed"><button disabled class="disabled:cursor-not-allowed"><svg></svg></button><input class="sr-only"></div>'
    )
    expect(() => expectNotAllowedEverywhere(good.querySelector('#r')!)).not.toThrow()
    good.remove()
    const bad = dom(
      '<div id="r" class="cursor-not-allowed"><span class="cursor-pointer">browse</span></div>'
    )
    expect(() => expectNotAllowedEverywhere(bad.querySelector('#r')!)).toThrow()
    bad.remove()
  })
})
