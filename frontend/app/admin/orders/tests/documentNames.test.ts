import { describe, expect, it } from 'vitest'
import * as contracts from '@dorado/contracts'
import { DOCUMENT_NAMES } from '@dorado/components'

type NameList = { options: readonly string[] }

function orderDocumentNames(): readonly string[] {
  const found = (contracts as Record<string, unknown>).OrderDocumentName as NameList | undefined
  expect(found, 'OrderDocumentName is not exported by @dorado/contracts').toBeTruthy()
  return found!.options
}

describe('the names of an order document and the component library', () => {
  it('the library knows every name an order document can carry', () => {
    const library: readonly string[] = DOCUMENT_NAMES
    expect(orderDocumentNames().filter((name) => !library.includes(name))).toEqual([])
  })

  it('the library knows Sales Invoice and Quote Estimate by name', () => {
    const library: readonly string[] = DOCUMENT_NAMES
    expect(library).toContain('Sales Invoice')
    expect(library).toContain('Quote Estimate')
  })

  it('the ten order document names are all held, so the check above is not empty', () => {
    expect(orderDocumentNames()).toHaveLength(10)
  })
})
