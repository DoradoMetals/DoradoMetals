import { screen, within } from '@testing-library/react'

// One crumb as a screen draws it: its label, where it links (null when it is not
// a link) and whether it is the current page (aria-current="page").
export type Crumb = { label: string; href: string | null; current: boolean }

export const crumbNav = () => screen.getByRole('navigation', { name: 'Breadcrumb' })

export function trailOf(nav: HTMLElement = crumbNav()): Crumb[] {
  return within(nav)
    .getAllByRole('listitem')
    .map((item) => ({
      label: item.textContent?.trim() ?? '',
      href: item.querySelector('a')?.getAttribute('href') ?? null,
      current: item.querySelector('[aria-current="page"]') !== null,
    }))
}

export const link = (label: string, href: string): Crumb => ({ label, href, current: false })
export const page = (label: string): Crumb => ({ label, href: null, current: true })

// True when `first` comes before `second` in the document.
export const precedes = (first: Node, second: Node) =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
