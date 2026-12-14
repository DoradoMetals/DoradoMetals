import { describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@testing-library/react'

import { Upload, type UploadProps } from './Upload'
import { classList, setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import {
  expectNoHoverLookWithin,
  expectNotAllowedCursor,
  expectNotAllowedEverywhere,
  expectShowsNotAllowed,
} from '../test/disabledClasses'

const pdf = new File(['%PDF'], 'assay.pdf', { type: 'application/pdf' })
const png = new File(['png'], 'Photo.PNG', { type: 'image/png' })
const txt = new File(['txt'], 'notes.txt', { type: 'text/plain' })

const states: [string, Partial<UploadProps>][] = [
  ['default', {}],
  ['hint', { hint: 'PDF or images up to 10 MB' }],
  ['disabled', { disabled: true }],
  [
    'with files',
    { attachments: [<p key="a">assay.pdf</p>, <p key="b">photo.png</p>], maxFiles: 5 },
  ],
  ['full', { fileCount: 2, maxFiles: 2 }],
  ['error', { error: { reason: 'size', title: 'Too big', remedy: 'Pick a smaller file' } }],
  ['clear all', { onClearAll: () => {}, fileCount: 1 }],
  ['custom icon and prompt', { icon: <span>icon</span>, prompt: 'Drop a scan or' }],
]

const input = (container: HTMLElement) =>
  container.querySelector('input[type="file"]') as HTMLInputElement

describe('Upload state matrix', () => {
  it.each(states)('%s renders and axe finds nothing', async (_name, props) => {
    const { container } = setup(<Upload onFiles={() => {}} {...props} />)
    expect(input(container)).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('the default card keeps its class list', () => {
    const { container } = setup(<Upload onFiles={() => {}} />)
    expect(classList(container.firstElementChild)).toMatchInlineSnapshot(`
      [
        "bg-card",
        "border",
        "border-border",
        "flex",
        "flex-col",
        "hover:border-border-strong",
        "rounded-xl",
        "transition-colors",
        "w-full",
      ]
    `)
  })
})

describe('Upload behaviour', () => {
  it('picking keeps only accepted files: extensions, wildcards and exact types', async () => {
    const onFiles = vi.fn()
    const { user, container } = setup(<Upload onFiles={onFiles} multiple accept=".pdf, image/*" />)
    await user.upload(input(container), [pdf, png, txt])
    expect(onFiles).toHaveBeenCalledWith([pdf, png])
    onFiles.mockClear()
    const exact = setup(<Upload onFiles={onFiles} multiple accept="text/plain" />)
    await exact.user.upload(input(exact.container), [txt])
    expect(onFiles).toHaveBeenCalledWith([txt])
  })

  it('single mode passes only the first file; nothing accepted passes nothing', async () => {
    const onFiles = vi.fn()
    const { user, container } = setup(<Upload onFiles={onFiles} />)
    await user.upload(input(container), [pdf, png])
    expect(onFiles).toHaveBeenCalledWith([pdf])
    onFiles.mockClear()
    const strict = setup(<Upload onFiles={onFiles} accept=".pdf" />)
    fireEvent.change(input(strict.container), { target: { files: [txt] } })
    expect(onFiles).not.toHaveBeenCalled()
  })

  it('the same file can be picked twice because the input resets', async () => {
    const onFiles = vi.fn()
    const { user, container } = setup(<Upload onFiles={onFiles} />)
    await user.upload(input(container), pdf)
    expect(input(container).value).toBe('')
    await user.upload(input(container), pdf)
    expect(onFiles).toHaveBeenCalledTimes(2)
  })

  it('dropping files takes them, says Drop here while over, and clears after', () => {
    const onFiles = vi.fn()
    const { container, getByText, queryByText } = setup(
      <Upload onFiles={onFiles} multiple hint="PDF only" />
    )
    const zone = container.querySelector('label') as HTMLElement
    fireEvent.dragOver(zone)
    expect(getByText('Drop here!')).toBeTruthy()
    expect(input(container).getAttribute('aria-describedby')).toBeNull()
    fireEvent.drop(zone, { dataTransfer: { files: [pdf, png] } })
    expect(onFiles).toHaveBeenCalledWith([pdf, png])
    expect(queryByText('Drop here!')).toBeNull()
  })

  it('a full or disabled zone ignores drag and drop', () => {
    const onFiles = vi.fn()
    const { container, queryByText, rerender } = setup(
      <Upload onFiles={onFiles} fileCount={1} maxFiles={1} />
    )
    const zone = () => container.querySelector('label') as HTMLElement
    fireEvent.dragOver(zone())
    expect(queryByText('Drop here!')).toBeNull()
    fireEvent.drop(zone(), { dataTransfer: { files: [pdf] } })
    rerender(<Upload onFiles={onFiles} disabled />)
    fireEvent.drop(zone(), { dataTransfer: { files: [pdf] } })
    expect(onFiles).not.toHaveBeenCalled()
    expect(input(container).disabled).toBe(true)
  })

  it('the file input is reachable by Tab and Clear all fires from the keyboard', async () => {
    const onClearAll = vi.fn()
    const { user, container } = setup(
      <Upload onFiles={() => {}} onClearAll={onClearAll} fileCount={1} />
    )
    await user.tab()
    expect(document.activeElement).toBe(input(container))
    await user.tab()
    await user.keyboard('{Enter}')
    expect(onClearAll).toHaveBeenCalledTimes(1)
  })

  it('counts read singular, plural and against a ceiling', () => {
    const { getByRole, rerender } = setup(<Upload onFiles={() => {}} fileCount={1} />)
    expect(getByRole('status').textContent).toBe('1 file')
    rerender(<Upload onFiles={() => {}} fileCount={0} />)
    expect(getByRole('status').textContent).toBe('0 files')
    rerender(<Upload onFiles={() => {}} fileCount={3} maxFiles={10} />)
    expect(getByRole('status').textContent).toBe('3 of 10')
  })

  it('unmounting in the middle of a drag logs nothing', () => {
    const { container, unmount } = setup(<Upload onFiles={() => {}} />)
    fireEvent.dragOver(container.querySelector('label') as HTMLElement)
    unmount()
    expect(container.innerHTML).toBe('')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A disabled Upload
// is a wrapper disabled by class only: the root carried `pointer-events-none`, which the drop zone,
// its "browse" link and the Clear all button inherited, so the pointer fell through to whatever lay
// beneath. The root carries `cursor-not-allowed` and takes the pointer; what is inside it shows
// not-allowed or lets the pointer through to the root, and does nothing.
describe('a disabled Upload shows the not-allowed cursor', () => {
  const disabled = () =>
    setup(
      <Upload
        onFiles={() => {}}
        disabled
        hint="PDF only"
        onClearAll={() => {}}
        fileCount={1}
        attachments={<p>assay.pdf</p>}
      />
    )
  const rootOf = (container: HTMLElement) => container.firstElementChild as HTMLElement

  it('the root carries cursor-not-allowed and no own pointer-events-none', () => {
    const { container } = disabled()
    expectNotAllowedCursor(classList(rootOf(container)), 'cursor-not-allowed', 'root')
  })

  it('a pointer over the drop zone, its browse link, the file list or Clear all shows not-allowed', () => {
    const { container } = disabled()
    expectNotAllowedEverywhere(rootOf(container), 'disabled upload')
  })

  it('nothing inside it changes on hover: the root, the zone, the browse link and Clear all', () => {
    const { container } = disabled()
    expectNoHoverLookWithin(rootOf(container), 'disabled upload')
  })

  it('an enabled upload does not say not-allowed, and still lights its border on hover', () => {
    const { container } = setup(<Upload onFiles={() => {}} />)
    expect(classList(rootOf(container))).not.toContain('cursor-not-allowed')
    expect(classList(rootOf(container))).toContain('hover:border-border-strong')
    expect(classList(container.querySelector('label'))).toContain('cursor-pointer')
  })
})

// Decided after the census (docs/waves/disabled-cursor.md, 2026-12-13): a full Upload (`maxFiles`
// reached) shows the not-allowed cursor on its drop zone. It already ignores a drop, and it is not
// dimmed. The zone switched its own pointer events off and kept cursor-pointer, so the cursor of
// whatever lay beneath showed.
describe('a full Upload shows the not-allowed cursor on its drop zone', () => {
  it('the zone shows not-allowed and takes the pointer', () => {
    const { container } = setup(<Upload onFiles={() => {}} maxFiles={1} fileCount={1} />)
    expectShowsNotAllowed(container.querySelector('label')!, 'full drop zone')
  })
})

// No file dialog, no drop, and no Clear all by mouse or keyboard: pointer-events-none stopped only
// the mouse, and a keyboard Enter on the Clear all button got through.
describe('a disabled Upload does nothing', () => {
  it('a click on the zone, its text or its browse link opens no file dialog', async () => {
    const onClick = vi.fn()
    const { user, container, getByText } = setup(
      <Upload onFiles={() => {}} disabled hint="PDF only" />
    )
    input(container).addEventListener('click', onClick)
    await user.click(container.querySelector('label')!)
    await user.click(getByText('browse'))
    await user.click(getByText('PDF only'))
    expect(onClick).not.toHaveBeenCalled()
    expect(input(container).disabled).toBe(true)
  })

  it('a drag over and a drop take no file and show no drop target', () => {
    const onFiles = vi.fn()
    const { container, queryByText } = setup(<Upload onFiles={onFiles} disabled />)
    const zone = container.querySelector('label') as HTMLElement
    fireEvent.dragOver(zone)
    fireEvent.drop(zone, { dataTransfer: { files: [pdf] } })
    expect(queryByText('Drop here!')).toBeNull()
    expect(onFiles).not.toHaveBeenCalled()
  })

  // Button's answer, kept for every disabled control: the click does not reach a clickable parent.
  // The root is disabled by class only, and its own surface takes the pointer.
  it('a click on the disabled root itself does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, container } = setup(
      <div onClick={onParent}>
        <Upload onFiles={() => {}} disabled />
      </div>
    )
    await user.click(container.firstElementChild!.firstElementChild as HTMLElement)
    expect(onParent).not.toHaveBeenCalled()
  })

  it('an enabled upload still lets a click on its root reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, container } = setup(
      <div onClick={onParent}>
        <Upload onFiles={() => {}} />
      </div>
    )
    await user.click(container.firstElementChild!.firstElementChild as HTMLElement)
    expect(onParent).toHaveBeenCalledTimes(1)
  })

  it('Clear all fires nothing, by a click or from the keyboard, and takes no focus', async () => {
    const onClearAll = vi.fn()
    const { user, getByRole } = setup(
      <Upload onFiles={() => {}} disabled onClearAll={onClearAll} fileCount={1} />
    )
    await user.click(getByRole('button', { name: 'Clear all' }))
    await user.tab()
    await user.keyboard('{Enter}{ }')
    expect(onClearAll).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
  })
})
