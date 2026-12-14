// What a test needs to prove "nothing moved": every class that is not a background, and every
// attribute that is not a state flag or a generated id, down the whole subtree. jsdom has no
// layout, so a shift that classes cause shows here; one that the browser causes (a baseline, a
// rounding) does not, and a browser capture has to settle it.

const BACKGROUND = /(^|:)bg-/

// State a selection or a tick may change.
const STATE = ['aria-selected', 'aria-checked', 'data-state', 'data-selected']
// Generated per render.
const IDENTITY = ['id', 'for', 'aria-controls', 'aria-labelledby', 'aria-describedby']

export type Box = {
  tag: string
  classes: string[]
  attrs: Record<string, string>
  children: Box[]
}

export function boxSignature(element: Element, alsoState: string[] = []): Box {
  const skip = new Set([...STATE, ...IDENTITY, ...alsoState, 'class'])
  return {
    tag: element.tagName.toLowerCase(),
    classes: Array.from(element.classList)
      .filter((token) => !BACKGROUND.test(token))
      .sort(),
    attrs: Object.fromEntries(
      Array.from(element.attributes)
        .filter((attr) => !skip.has(attr.name))
        .map((attr) => [attr.name, attr.value])
    ),
    // A checkbox's own box is compared; what it draws inside when ticked is compared in the
    // component's own test.
    children:
      element.getAttribute('role') === 'checkbox'
        ? []
        : Array.from(element.children).map((child) => boxSignature(child, alsoState)),
  }
}
