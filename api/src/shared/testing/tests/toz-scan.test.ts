import { test } from 'vitest'
import assert from 'node:assert/strict'
import { ozFindings, pageTexts } from '#shared/testing/toz-scan.ts'

const NBSP = ' '

const reported = (text: string, names: string[] = []): boolean =>
  ozFindings([text], names).length === 1

test('the scan reports a figure followed by oz', () => {
  assert.equal(reported('0.429 oz'), true)
  assert.equal(reported('Gold weight 4 oz'), true)
  assert.equal(reported('10oz'), true)
})

test('the scan reports a figure followed by t oz', () => {
  assert.equal(reported('Weight 10.0 t oz'), true)
})

test('the scan reports upper case and mixed case', () => {
  assert.equal(reported('10 OZ'), true)
  assert.equal(reported('10 Oz'), true)
  assert.equal(reported('10 T OZ'), true)
})

test('the scan reports a no-break space or many spaces between the figure and the unit', () => {
  assert.equal(reported(`10${NBSP}oz`), true)
  assert.equal(reported('10   oz'), true)
})

test('the scan reports a no-break space or many spaces between t and oz', () => {
  assert.equal(reported(`10 t${NBSP}oz`), true)
  assert.equal(reported(`10${NBSP}t${NBSP}oz`), true)
  assert.equal(reported('10 t   oz'), true)
})

test('the scan reports a slash and oz after a figure or a money amount', () => {
  assert.equal(reported('$4,012.50/oz'), true)
  assert.equal(reported('$4,012.50 / oz'), true)
  assert.equal(reported('10 /oz'), true)
  assert.equal(reported('10/ oz'), true)
})

test('the scan reports per oz and per troy oz', () => {
  assert.equal(reported('Price $1,800.00 per oz (75% of spot)'), true)
  assert.equal(reported('priced per troy oz'), true)
  assert.equal(reported('Per Troy Oz'), true)
})

test('the scan reports per and any white space before oz', () => {
  assert.equal(reported(`per${NBSP}oz`), true)
  assert.equal(reported('per   oz'), true)
  assert.equal(reported(`per${NBSP}troy${NBSP}oz`), true)
})

test('the scan does not report toz', () => {
  assert.equal(reported('10 toz'), false)
  assert.equal(reported('10.0 toz'), false)
  assert.equal(reported('10 TOZ'), false)
  assert.equal(reported(`10${NBSP}toz`), false)
  assert.equal(reported('Weight 10.0 toz'), false)
})

test('the scan does not report a per or a slash with toz', () => {
  assert.equal(reported('per toz'), false)
  assert.equal(reported('priced per troy toz'), false)
  assert.equal(reported('/ toz'), false)
  assert.equal(reported('$4,012.50/toz'), false)
  assert.equal(reported('$4,012.50 / toz'), false)
})

test('the scan does not report a unit label with no figure before it', () => {
  assert.equal(reported('Troy Oz'), false)
  assert.equal(reported('Pool Troy Oz Remediated'), false)
})

test('the scan does not report a product name that the caller lists', () => {
  const names = ['1 oz Gold American Eagle', '10 oz Silver Bar']
  assert.equal(reported('1 oz Gold American Eagle', names), false)
  assert.equal(reported('Lot 2481-B · 10 oz Silver Bar', names), false)
  assert.equal(reported('1 oz Gold American Eagle 0.429 oz', names), true)
  assert.equal(reported('1 oz Gold American Eagle'), true, 'an unlisted name is a figure')
})

test('pageTexts splits a page into its text nodes and drops the style block', () => {
  const html = '<style>a { b: 1 oz }</style><p>Gold</p><p>0.429 toz</p>'
  assert.deepEqual(pageTexts(html), ['Gold', '0.429 toz'])
})
