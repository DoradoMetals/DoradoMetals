import { expect } from 'vitest'

// The checks behind docs/waves/disabled-cursor.md, shared by every control that follows the rule:
// a disabled control shows `cursor: not-allowed`, does nothing and does not change on hover.
// jsdom computes no cursor and no `:hover`, so these read the class tokens the way the browser
// would resolve them. Tailwind 4.3.3 emits `hover` < `focus-visible` < `active` < `enabled` <
// `disabled` < `aria-disabled` < `data-[...]`, and the later of two rules of equal specificity wins.

export type ParsedToken = { variants: string[]; utility: string }

// Split on the `:` that sit outside [] and (): `data-[state=unchecked]:hover:bg-accent`,
// `[&>tr:hover]:bg-highest` and `border-(length:--stroke-emphasis)` each keep their own colons.
export function parseToken(token: string): ParsedToken {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < token.length; i++) {
    const ch = token[i]
    if (ch === '[' || ch === '(') depth++
    else if (ch === ']' || ch === ')') depth--
    else if (ch === ':' && depth === 0) {
      parts.push(token.slice(start, i))
      start = i + 1
    }
  }
  const utility = token.slice(start)
  return { variants: parts, utility }
}

const HOVER = /^(group-|peer-)?hover(\/.+)?$/
const DISABLED = /^(group-|peer-)?(disabled|aria-disabled|data-\[disabled\])(\/.+)?$/
const ENABLED =
  /^(group-|peer-)?(enabled|not-disabled|not-aria-disabled|not-data-\[disabled\])(\/.+)?$/
// A disabled variant of the element itself, the kind that sorts after `hover:` and wins it.
const OWN_DISABLED = /^(disabled|aria-disabled|data-\[disabled\])$/
// A selector that leaves the disabled state out: `[&>button:enabled:hover]`,
// `[&>tr:not([aria-disabled=true]):hover]`, `[&:not([data-disabled])]`. A selector that only names
// the state (`[&>tr[aria-disabled=true]:hover]`, `[&:disabled]`) picks the disabled element out
// instead of leaving it out, so it guards nothing.
const LEAVES_DISABLED_OUT =
  /:enabled|:not\((:disabled|\[disabled\]|\[aria-disabled(=("?)true\3)?\]|\[data-disabled\])\)/
const excludesDisabled = (variant: string) =>
  ENABLED.test(variant) || (variant.startsWith('[') && LEAVES_DISABLED_OUT.test(variant))

// `[&>tr:hover]:bg-highest` styles a child on hover; the selector sits inside the brackets.
const isHover = (variant: string) =>
  HOVER.test(variant) || (variant.startsWith('[') && /:hover/.test(variant))

// The CSS property a utility sets, as far as a hover guard needs it: `bg-*` is the background,
// `opacity-*` the opacity. `text-*` is the size (`text-small`, the theme's type scale), the
// alignment or the colour, and `border-*` the width (`border`, `border-2`, `border-(length:…)`),
// the style or the colour: `disabled:text-small` does not undo `hover:text-foreground`, and
// `disabled:border` does not undo `hover:border-primary`.
const TEXT_SIZE =
  /^text-((xs|sm|base|lg|\d?xl|micro|small|body|field|display|h[1-6]|stat(-[\w]+)?)(\/.+)?|[[(]length:.+)$/
const BORDER_WIDTH = /^border(-[xytrblse])?(-\d+|-\[length:[^\]]+\]|-\(length:[^)]+\))?$/
export function propertyOf(utility: string): string {
  const u = utility.replace(/^[!-]/, '')
  if (/^(no-)?underline$|^overline$|^line-through$/.test(u)) return 'text-decoration-line'
  if (u.startsWith('underline-offset')) return 'underline-offset'
  if (u.startsWith('inset-ring')) return 'inset-ring'
  if (TEXT_SIZE.test(u)) return 'font-size'
  if (/^text-(left|center|right|justify|start|end)$/.test(u)) return 'text-align'
  if (/^text-(wrap|nowrap|balance|pretty)$/.test(u)) return 'text-wrap'
  if (/^text-(ellipsis|clip)$/.test(u)) return 'text-overflow'
  if (u.startsWith('text-')) return 'color'
  if (BORDER_WIDTH.test(u)) return 'border-width'
  if (/^border-(solid|dashed|dotted|double|hidden|none)$/.test(u)) return 'border-style'
  if (u.startsWith('border-')) return 'border-color'
  return u.split('-')[0] ?? u
}

// A token that sets `pointer-events: none` on the element itself. `[&_svg]:pointer-events-none`
// styles an icon inside the control and is not the control's own.
export function ownPointerOff(tokens: string[]): string[] {
  return tokens.filter(
    (token) => !token.startsWith('[&') && /(^|:)pointer-events-none$/.test(token)
  )
}

type Parsed = ParsedToken & { token: string }

const sameVariants = (a: string[], b: string[]) =>
  a.length === b.length && a.every((v) => b.includes(v))

// The value an element shows at rest in the state a hover token names: of the tokens with no hover
// variant that set the same property under variants the hover token carries too, the most specific,
// and of two as specific the later. For `disabled:hover:bg-card` that is `disabled:bg-*` when there
// is one, else the bare `bg-*`.
function restingValue(t: Parsed, parsed: Parsed[]): string | null {
  const rest = t.variants.filter((v) => !isHover(v))
  let best: Parsed | null = null
  for (const r of parsed) {
    if (r.variants.some(isHover) || propertyOf(r.utility) !== propertyOf(t.utility)) continue
    if (!r.variants.every((v) => rest.includes(v))) continue
    if (best === null || r.variants.length >= best.variants.length) best = r
  }
  return best?.utility ?? null
}

// A hover token under a disabled variant applies only while the control is disabled. It is a
// restore, and no hover look, only when it sets the value the element shows at rest in that same
// state: `disabled:hover:bg-card` beside `bg-card` is; `disabled:hover:bg-accent` is the hover look
// itself, spelled for the disabled state (an `enabled:` guard turned inside out).
const restores = (t: Parsed, parsed: Parsed[]) =>
  t.variants.some((v) => DISABLED.test(v)) && restingValue(t, parsed) === t.utility

// Every hover token on the element that still changes the look of a disabled one. A hover token is
// guarded when (a) a variant leaves the disabled state out (`enabled:`, group-/peer-enabled,
// `not-disabled:`, `not-aria-disabled:`, `not-data-[disabled]:`, or a selector with `:enabled` or
// `:not([aria-disabled=true])`), (b) it carries a disabled variant and restores the resting value,
// (c) a twin token carries the same variants plus a disabled one and restores the resting value
// (`hover:bg-accent` beside `disabled:hover:bg-card` and `bg-card`), or (d) it is a bare `hover:X`
// and a bare `disabled:`, `aria-disabled:` or `data-[disabled]:` token sets the same property
// (Button's `hover:opacity-85` against `disabled:opacity-50`: the disabled rule has the same
// specificity and sorts later). A compound hover token (`data-[state=checked]:hover:opacity-85`)
// outweighs a bare `disabled:` class on specificity, so (d) never covers it. A selector that only
// names the disabled state (`[&>tr[aria-disabled=true]:hover]:bg-x`) is a hover look on the
// disabled row, and no restore this check can prove: the row's resting ground is not on the body.
export function unguardedHover(tokens: string[]): string[] {
  const parsed: Parsed[] = tokens.map((token) => ({ token, ...parseToken(token) }))
  return parsed
    .filter((t) => t.variants.some(isHover))
    .filter((t) => {
      if (t.variants.some(excludesDisabled)) return false
      if (t.variants.some((v) => DISABLED.test(v))) return !restores(t, parsed)
      const property = propertyOf(t.utility)
      return !parsed.some((r) => {
        if (r === t || propertyOf(r.utility) !== property) return false
        const twin =
          sameVariants(
            r.variants.filter((v) => !DISABLED.test(v)),
            t.variants
          ) && restores(r, parsed)
        const sortsLater =
          t.variants.length === 1 &&
          t.variants[0] === 'hover' &&
          r.variants.length === 1 &&
          OWN_DISABLED.test(r.variants[0]!)
        return twin || sortsLater
      })
    })
    .map((t) => t.token)
}

// A selector this check cannot read matches nothing.
const matches = (el: Element, selector: string) => {
  try {
    return el.matches(selector)
  } catch {
    return false
  }
}

// A state variant `not-` can turn around: `not-data-[disabled]:data-[readonly]:cursor-default`.
const STATE = /^(disabled|enabled|aria-disabled|data-\[.+\]|aria-\[.+\])$/

// Does a state variant hold for this element at rest? `hover:`, `focus:` and the like never do.
function applies(variant: string, el: Element): boolean {
  if (variant === 'disabled') return el.matches(':disabled')
  if (variant === 'enabled') return el.matches(':enabled')
  if (variant === 'aria-disabled') return el.getAttribute('aria-disabled') === 'true'
  const not = /^not-(.+)$/.exec(variant)
  if (not && STATE.test(not[1]!)) return !applies(not[1]!, el)
  // `[[data-disabled]>&]:pointer-events-none` styles the element when its parent matches.
  const parent = /^\[(.+)>&\]$/.exec(variant)
  if (parent) return el.parentElement !== null && matches(el.parentElement, parent[1]!)
  const data = /^data-\[([\w-]+)(?:=([^\]]+))?\]$/.exec(variant)
  if (data) {
    const value = el.getAttribute(`data-${data[1]}`)
    return data[2] === undefined ? value !== null : value === data[2]
  }
  const aria = /^aria-\[([\w-]+)=([^\]]+)\]$/.exec(variant)
  if (aria) return el.getAttribute(`aria-${aria[1]}`) === aria[2]
  const has = /^has-\[(.+)\]$/.exec(variant)
  if (has) return el.querySelector(has[1]!) !== null
  if (variant === 'has-disabled') return el.querySelector(':disabled') !== null
  return false
}

// Tokens an ancestor aims at this element by selector: `[&>button]:cursor-not-allowed` on a cell
// styles the button directly inside it, `[&_svg]:size-4` every svg below.
function aimedAt(el: Element): ParsedToken[] {
  const found: ParsedToken[] = []
  for (let ancestor = el.parentElement; ancestor; ancestor = ancestor.parentElement) {
    for (const raw of Array.from(ancestor.classList)) {
      const token = parseToken(raw)
      if (token.variants.length !== 1) continue
      const child = /^\[&>(.+)\]$/.exec(token.variants[0]!)
      const below = /^\[&_(.+)\]$/.exec(token.variants[0]!)
      if (child && ancestor === el.parentElement && matches(el, child[1]!)) found.push(token)
      if (below && matches(el, below[1]!)) found.push(token)
    }
  }
  return found
}

// The `cursor-*` class that wins on this element: one under a state variant that holds, or aimed
// at it by an ancestor's selector, beats the bare class (it sorts later), and of several the last
// one wins.
function cursorOf(el: Element): string | null {
  const own = Array.from(el.classList)
    .map(parseToken)
    .filter((t) => t.utility.startsWith('cursor-') && t.variants.every((v) => applies(v, el)))
  const aimed = aimedAt(el).filter((t) => t.utility.startsWith('cursor-'))
  const stated = [...own.filter((t) => t.variants.length > 0), ...aimed]
  const pool = stated.length > 0 ? stated : own
  return pool.length > 0 ? pool[pool.length - 1]!.utility : null
}

const pointerOff = (el: Element) =>
  Array.from(el.classList)
    .map(parseToken)
    .some((t) => t.utility === 'pointer-events-none' && t.variants.every((v) => applies(v, el))) ||
  aimedAt(el).some((t) => t.utility === 'pointer-events-none')

// The user agent gives these their own cursor, so a parent's cursor never reaches them.
const setsOwnCursor = (el: Element) =>
  ['button', 'input', 'textarea', 'select', 'label', 'summary'].includes(
    el.tagName.toLowerCase()
  ) ||
  (el.tagName === 'A' && el.hasAttribute('href'))

// What a pointer over `el` shows, from classes alone, inside the control that `boundary` is the
// root of. Pointer events are inherited, so the highest element on the way up with them off hides
// everything under it, and the pointer lands on its parent. Cursor is inherited too, except where
// the user agent sets one on the element itself. Returns the winning `cursor-*` utility,
// 'ua' when the browser's own cursor shows, 'inherited' when nothing here says, 'outside' when
// the pointer falls through the whole control to what lies beneath it.
export function shownCursor(el: Element, boundary: Element): string {
  let target: Element | null = el
  for (let cur: Element | null = el; cur; cur = cur === boundary ? null : cur.parentElement) {
    if (pointerOff(cur)) target = cur.parentElement
  }
  if (target === null || !boundary.contains(target)) return 'outside'
  for (let cur: Element | null = target; cur; cur = cur === boundary ? null : cur.parentElement) {
    const own = cursorOf(cur)
    if (own) return own
    if (setsOwnCursor(cur)) return 'ua'
  }
  return 'inherited'
}

// A disabled part that Radix marks with both the attribute and `data-disabled`, where either
// spelling of the cursor class is right: the pointer lands on it, and it shows not-allowed.
export function expectShowsNotAllowed(el: Element, label = 'control'): void {
  expect(
    ownPointerOff(Array.from(el.classList)),
    `${label} switches its own pointer events off`
  ).toEqual([])
  expect(shownCursor(el, el), `${label} shows`).toBe('cursor-not-allowed')
}

// A disabled control whose cursor reads `not-allowed` and that still takes the pointer.
export function expectNotAllowedCursor(tokens: string[], cursor: string, label = 'control'): void {
  expect(tokens, `${label} carries ${cursor}`).toContain(cursor)
  expect(ownPointerOff(tokens), `${label} switches its own pointer events off`).toEqual([])
}

// A disabled control keeps its look when it is hovered.
export function expectNoHoverLook(tokens: string[], label = 'control'): void {
  expect(unguardedHover(tokens), `${label} changes on hover`).toEqual([])
}

// Every part of a disabled control that can take the pointer keeps its look when it is hovered. The
// root is always checked: it takes the pointer, or the cursor test fails. A part inside an element
// below the root that switches pointer events off (a child of a wrapper disabled by class only may
// do so) is never hovered, so its hover classes are moot.
export function expectNoHoverLookWithin(root: Element, label = 'control'): void {
  for (const part of [root, ...Array.from(root.querySelectorAll('*'))]) {
    let hovered = true
    for (let cur: Element | null = part; cur && cur !== root; cur = cur.parentElement) {
      if (pointerOff(cur)) hovered = false
    }
    if (hovered) {
      expectNoHoverLook(Array.from(part.classList), `${label}: <${part.tagName.toLowerCase()}>`)
    }
  }
}

// Every part of a disabled control shows not-allowed, or lets the pointer through to a part that does.
export function expectNotAllowedEverywhere(root: Element, label = 'control'): void {
  const parts = [root, ...Array.from(root.querySelectorAll('*'))].filter(
    (part) => !part.classList.contains('sr-only')
  )
  for (const part of parts) {
    const where = `${label}: <${part.tagName.toLowerCase()} class="${part.getAttribute('class') ?? ''}">`
    expect(shownCursor(part, root), where).toBe('cursor-not-allowed')
  }
}
