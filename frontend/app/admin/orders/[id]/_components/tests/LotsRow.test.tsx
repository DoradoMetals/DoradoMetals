import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Table, TableBody } from '@dorado/components'

import { boxSignature } from './boxes'

import { LotsRow, type OrderLotRow } from '../LotsRow'
import { action, bullionLot, scrapLot, shortLot } from './detailFixtures'

const inTable = (node: React.ReactNode) =>
  render(
    <Table>
      <TableBody>{node}</TableBody>
    </Table>
  )

describe('LotsRow', () => {
  test('Type=Scrap: dash for qty, weight, purity and premium inputs with units, price', () => {
    inTable(<LotsRow lot={scrapLot} kind="scrap" />)
    expect(screen.getByRole('row').getAttribute('data-type')).toBe('scrap')
    expect((screen.getByLabelText('Gross, 14 Karat Gold') as HTMLInputElement).value).toBe('142.5')
    expect((screen.getByLabelText('Net, 14 Karat Gold') as HTMLInputElement).value).toBe('139.22')
    expect(screen.getAllByText('g')).toHaveLength(2)
    expect(screen.getAllByText('%')).toHaveLength(2)
    expect(screen.getByText('—')).toBeTruthy()
    expect(screen.getByText('$5,102.40')).toBeTruthy()
  })

  test('Type=Bullion: qty input, dashes for weight and purity', () => {
    inTable(<LotsRow lot={bullionLot} kind="scrap" />)
    expect(screen.getByRole('row').getAttribute('data-type')).toBe('bullion')
    expect((screen.getByLabelText('Qty, 1 oz Gold American Eagle') as HTMLInputElement).value).toBe(
      '2'
    )
    expect(screen.getAllByText('—')).toHaveLength(3)
  })

  test('Stock=Short: Allocate from inventory calls back with the order lot id', () => {
    const onAllocate = vi.fn()
    inTable(<LotsRow lot={shortLot} kind="bullion" onAllocate={onAllocate} />)
    fireEvent.click(screen.getByRole('button', { name: 'Allocate from inventory' }))
    expect(onAllocate).toHaveBeenCalledWith(shortLot.id)
  })

  test('selection reports through the checkbox', () => {
    const onSelectedChange = vi.fn()
    inTable(<LotsRow lot={scrapLot} kind="scrap" onSelectedChange={onSelectedChange} />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select 14 Karat Gold' }))
    expect(onSelectedChange).toHaveBeenCalledWith(true)
  })

  test('a lot link goes to the lot when lotHref is given', () => {
    inTable(<LotsRow lot={scrapLot} kind="scrap" lotHref={(id) => `/admin/lots/${id}`} />)
    expect(screen.getByRole('link', { name: 'Lot 2481-A' }).getAttribute('href')).toBe(
      `/admin/lots/${scrapLot.lot_id}`
    )
  })

  test('premium edits go back as a ratio', () => {
    const onEdit = vi.fn()
    inTable(<LotsRow lot={scrapLot} kind="scrap" editable onEdit={onEdit} />)
    const premium = screen.getByLabelText('Premium, 14 Karat Gold')
    fireEvent.change(premium, { target: { value: '94' } })
    fireEvent.blur(premium)
    expect(onEdit).toHaveBeenCalledWith(scrapLot.id, { premium: 0.94 })
    expect(action('edit_lots').name).toBe('edit_lots')
  })

  test('Lots Row Mobile: name and price over labelled fields; bullion and short variants', () => {
    const { unmount } = render(<LotsRow lot={scrapLot} kind="scrap" layout="mobile" />)
    expect(screen.getByText('14 Karat Gold')).toBeTruthy()
    for (const label of ['Gross', 'Net', 'Purity', 'Premium'])
      expect(screen.getByLabelText(label)).toBeTruthy()
    unmount()
    render(<LotsRow lot={shortLot} kind="bullion" layout="mobile" />)
    expect(screen.getByLabelText('Qty')).toBeTruthy()
    expect(screen.queryByLabelText('Gross')).toBeNull()
    expect(screen.getByRole('button', { name: 'Allocate from inventory' })).toHaveProperty(
      'disabled',
      true
    )
  })

  test('Lots Row Mobile: the select checkbox is off by default and shows on Show select', () => {
    const onSelectedChange = vi.fn()
    const { unmount } = render(
      <LotsRow lot={scrapLot} kind="scrap" layout="mobile" onSelectedChange={onSelectedChange} />
    )
    expect(screen.queryByRole('checkbox')).toBeNull()
    unmount()
    render(
      <LotsRow
        lot={scrapLot}
        kind="scrap"
        layout="mobile"
        showSelect
        onSelectedChange={onSelectedChange}
      />
    )
    fireEvent.click(screen.getByRole('checkbox'))
    expect(onSelectedChange).toHaveBeenCalledWith(true)
  })
})

describe('LotsRow layout', () => {
  test('every desktop input sits in a w-full min-w-0 wrapper', () => {
    inTable(<LotsRow lot={scrapLot} kind="scrap" />)
    expect(screen.getByRole('row').querySelectorAll('div.w-full.min-w-0')).toHaveLength(4)
  })
})

// Jacob, 2026-12-13: ticking a lot gave the row a highlight and moved its content about 1 px up.
// Figma's Lots Row set (Orders file 1392:4650) has no selected variant: only the checkbox
// instance changes. So a selected row differs from an unselected one in the checkbox state, in
// aria-selected / data-state, and in the background the data-state paints; in no box class.
describe('LotsRow selection does not change the row box', () => {
  const desktopBox = (lot: OrderLotRow, selected: boolean, kind: 'scrap' | 'bullion' = 'scrap') => {
    const { unmount } = inTable(
      <LotsRow lot={lot} kind={kind} selected={selected} onSelectedChange={() => {}} />
    )
    const row = screen.getByRole('row')
    const box = boxSignature(row)
    const state = {
      row: [row.getAttribute('aria-selected'), row.getAttribute('data-state')],
      checkbox: screen.getByRole('checkbox').getAttribute('aria-checked'),
    }
    unmount()
    return { box, state }
  }

  test('the row and every cell carry the same box classes selected and unselected', () => {
    const off = desktopBox(scrapLot, false)
    const on = desktopBox(scrapLot, true)
    expect(on.box).toEqual(off.box)
  })

  test('a bullion lot and a short lot do the same', () => {
    expect(desktopBox(bullionLot, true).box).toEqual(desktopBox(bullionLot, false).box)
    expect(desktopBox(shortLot, true, 'bullion').box).toEqual(
      desktopBox(shortLot, false, 'bullion').box
    )
  })

  test('only the checkbox state, aria-selected and data-state tell the two apart', () => {
    expect(desktopBox(scrapLot, false).state).toEqual({ row: [null, null], checkbox: 'false' })
    expect(desktopBox(scrapLot, true).state).toEqual({
      row: ['true', 'selected'],
      checkbox: 'true',
    })
  })

  test('the checkbox itself keeps its own box classes when ticked', () => {
    const classes = (selected: boolean) => {
      const { unmount } = inTable(
        <LotsRow lot={scrapLot} kind="scrap" selected={selected} onSelectedChange={() => {}} />
      )
      const list = Array.from(screen.getByRole('checkbox').classList).sort()
      unmount()
      return list
    }
    expect(classes(true)).toEqual(classes(false))
  })

  test('mobile: the row and its checkbox keep the same box classes, only data-selected differs', () => {
    const mobile = (selected: boolean) => {
      const { container, unmount } = render(
        <LotsRow
          lot={scrapLot}
          kind="scrap"
          layout="mobile"
          showSelect
          selected={selected}
          onSelectedChange={() => {}}
        />
      )
      const row = container.firstElementChild as HTMLElement
      const out = { box: boxSignature(row), flag: row.getAttribute('data-selected') }
      unmount()
      return out
    }
    expect(mobile(true).box).toEqual(mobile(false).box)
    expect([mobile(false).flag, mobile(true).flag]).toEqual([null, 'true'])
  })

  // The screen never prints the stored unit value 't oz'. A weight field shows
  // toz. An edit sends the number only.
  describe('a scrap lot in troy ounces', () => {
    const troy = { ...scrapLot, lot: { ...scrapLot.lot, unit: 't oz' } } as OrderLotRow

    test('Desktop: the gross and net fields end in toz', () => {
      inTable(<LotsRow lot={troy} kind="scrap" />)
      expect(screen.getAllByText(/^(?:toz|t oz)$/).map((el) => el.textContent)).toEqual([
        'toz',
        'toz',
      ])
      expect(screen.queryByText(/\bt oz\b/)).toBeNull()
    })

    test('Mobile: the gross and net fields end in toz', () => {
      render(<LotsRow lot={troy} kind="scrap" layout="mobile" />)
      expect(screen.getAllByText(/^(?:toz|t oz)$/).map((el) => el.textContent)).toEqual([
        'toz',
        'toz',
      ])
      expect(screen.queryByText(/\bt oz\b/)).toBeNull()
    })

    test('a weight edit sends the number and no unit', () => {
      const onEdit = vi.fn()
      inTable(<LotsRow lot={troy} kind="scrap" editable onEdit={onEdit} />)
      const net = screen.getByLabelText('Net, 14 Karat Gold')
      fireEvent.change(net, { target: { value: '140' } })
      fireEvent.blur(net)
      expect(onEdit).toHaveBeenCalledWith(troy.id, { post_melt: 140 })
    })
  })
})
