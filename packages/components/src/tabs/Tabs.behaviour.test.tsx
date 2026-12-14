import { describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@testing-library/react'
import * as React from 'react'

import { Tabs, TabsContent, TabsList, TabsTrigger } from './Tabs'
import { classList, setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectShowsNotAllowed } from '../test/disabledClasses'

function Set({
  variant,
  ...props
}: React.ComponentProps<typeof Tabs> & { variant?: 'underline' | 'boxed' }) {
  return (
    <Tabs {...props}>
      <TabsList variant={variant} aria-label="Sections">
        <TabsTrigger value="a">Alpha</TabsTrigger>
        <TabsTrigger value="b">Beta</TabsTrigger>
        <TabsTrigger value="c" disabled>
          Gamma
        </TabsTrigger>
        <TabsTrigger value="d">Delta</TabsTrigger>
      </TabsList>
      <TabsContent value="a">Alpha panel</TabsContent>
      <TabsContent value="b">Beta panel</TabsContent>
      <TabsContent value="c">Gamma panel</TabsContent>
      <TabsContent value="d">Delta panel</TabsContent>
    </Tabs>
  )
}

describe('Tabs state matrix', () => {
  it.each([
    ['underline', { variant: 'underline' as const }],
    ['boxed', { variant: 'boxed' as const }],
    ['vertical', { orientation: 'vertical' as const }],
  ])('%s renders and axe finds nothing', async (_name, props) => {
    const { container, getByRole } = setup(<Set defaultValue="a" {...props} />)
    expect(getByRole('tablist')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('the default list keeps its class list', () => {
    const { getByRole } = setup(<Set defaultValue="a" />)
    expect(classList(getByRole('tablist'))).toMatchInlineSnapshot(`
      [
        "border-b",
        "border-border",
        "flex",
        "gap-2xs",
        "items-center",
        "relative",
      ]
    `)
  })

  it('boxed draws no underline indicator', () => {
    const { getByRole } = setup(<Set defaultValue="a" variant="boxed" />)
    expect(getByRole('tablist').querySelector('span[aria-hidden]')).toBeNull()
  })
})

describe('Tabs behaviour', () => {
  it('arrows move and activate, skipping a disabled tab; Home and End reach the ends', async () => {
    const { user, getByRole, getByText } = setup(<Set defaultValue="a" />)
    await user.tab()
    expect(document.activeElement).toBe(getByRole('tab', { name: 'Alpha' }))
    await user.keyboard('{ArrowRight}')
    expect(getByText('Beta panel')).toBeTruthy()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(getByRole('tab', { name: 'Delta' }))
    await user.keyboard('{Home}')
    expect(getByRole('tab', { name: 'Alpha' }).getAttribute('aria-selected')).toBe('true')
    await user.keyboard('{End}')
    expect(getByRole('tab', { name: 'Delta' }).getAttribute('aria-selected')).toBe('true')
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(getByRole('tab', { name: 'Alpha' }))
  })

  it('Tab leaves the list for the active panel', async () => {
    const { user, getByRole } = setup(<Set defaultValue="b" />)
    await user.tab()
    expect(document.activeElement).toBe(getByRole('tab', { name: 'Beta' }))
    await user.tab()
    expect(document.activeElement).toBe(getByRole('tabpanel'))
  })

  it('controlled: the value prop wins and the callback fires', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole } = setup(<Set value="a" onValueChange={onValueChange} />)
    await user.click(getByRole('tab', { name: 'Delta' }))
    expect(onValueChange).toHaveBeenCalledWith('d')
    expect(getByRole('tab', { name: 'Alpha' }).getAttribute('aria-selected')).toBe('true')
  })

  it('a disabled tab ignores a click', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole } = setup(<Set defaultValue="a" onValueChange={onValueChange} />)
    await user.click(getByRole('tab', { name: 'Gamma' }))
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('the underline indicator measures the active tab and follows focus', async () => {
    const rect = (left: number, width: number) =>
      ({
        left,
        width,
        top: 0,
        right: left + width,
        bottom: 0,
        height: 0,
        x: left,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute('role') === 'tablist') return rect(10, 400)
        const index = ['Alpha', 'Beta', 'Gamma', 'Delta'].indexOf(this.textContent ?? '')
        return rect(10 + index * 100, 80)
      })
    const { user, getByRole } = setup(<Set defaultValue="b" />)
    const bar = () => getByRole('tablist').querySelector<HTMLElement>('span[aria-hidden]')!
    expect(bar().style.left).toBe('100px')
    expect(bar().style.width).toBe('80px')
    await user.click(getByRole('tab', { name: 'Delta' }))
    expect(bar().style.left).toBe('300px')
    spy.mockRestore()
  })

  it('re-measures when the list resizes, and still measures with no ResizeObserver', () => {
    const measured = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    class Immediate {
      constructor(private callback: () => void) {}
      observe() {
        this.callback()
      }
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', Immediate)
    const { unmount } = setup(<Set defaultValue="a" />)
    const withObserver = measured.mock.calls.length
    expect(withObserver).toBeGreaterThanOrEqual(4)
    unmount()
    vi.stubGlobal('ResizeObserver', undefined)
    measured.mockClear()
    setup(<Set defaultValue="a" />)
    expect(measured.mock.calls.length).toBe(2)
    vi.unstubAllGlobals()
  })

  it('with no active tab there is no indicator', () => {
    const { getByRole } = setup(<Set />)
    expect(getByRole('tablist').querySelector('span[aria-hidden]')).toBeNull()
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A disabled tab is
// a Radix trigger: a real button with the `disabled` attribute and `data-disabled`, which carried
// `cursor-pointer` and `disabled:pointer-events-none`. Hiding the pointer from it showed the cursor
// of whatever lay beneath. It takes the pointer and shows not-allowed (either spelling of the
// variant is right, Radix sets both), and it does not change on hover.
describe('a disabled tab shows the not-allowed cursor', () => {
  it('shows not-allowed and switches its own pointer events on', () => {
    const { getByRole } = setup(<Set defaultValue="a" />)
    const gamma = getByRole('tab', { name: 'Gamma' })
    expect(gamma.hasAttribute('data-disabled')).toBe(true)
    expectShowsNotAllowed(gamma, 'disabled tab')
  })

  it('shows not-allowed in the boxed variant too', () => {
    const { getByRole } = setup(<Set defaultValue="a" variant="boxed" />)
    expectShowsNotAllowed(getByRole('tab', { name: 'Gamma' }), 'disabled boxed tab')
  })

  it('does not change on hover', () => {
    const { getByRole } = setup(<Set defaultValue="a" />)
    expectNoHoverLook(classList(getByRole('tab', { name: 'Gamma' })), 'disabled tab')
  })

  // The exact token: a guard turned inside out (`disabled:hover:text-foreground`) also ends in
  // `hover:text-foreground`.
  it('an enabled tab keeps the pointer and the hover', () => {
    const { getByRole } = setup(<Set defaultValue="a" />)
    const beta = classList(getByRole('tab', { name: 'Beta' }))
    expect(beta).toContain('cursor-pointer')
    expect(beta).toContain('enabled:hover:text-foreground')
  })
})

// Radix selects on mouse-down and on focus, and reads the trigger's own `disabled`.
describe('a disabled tab does nothing', () => {
  it('a pointer press, a click and a key press leave the selected tab where it was', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole } = setup(<Set defaultValue="a" onValueChange={onValueChange} />)
    const gamma = getByRole('tab', { name: 'Gamma' })
    fireEvent.mouseDown(gamma, { button: 0 })
    await user.pointer({ keys: '[MouseLeft>]', target: gamma })
    await user.pointer({ keys: '[/MouseLeft]', target: gamma })
    await user.click(gamma)
    await user.tab()
    await user.keyboard('{Enter}{ }')
    expect(onValueChange).not.toHaveBeenCalled()
    expect(getByRole('tab', { name: 'Alpha' }).getAttribute('aria-selected')).toBe('true')
    expect(gamma.getAttribute('aria-selected')).toBe('false')
  })
})
