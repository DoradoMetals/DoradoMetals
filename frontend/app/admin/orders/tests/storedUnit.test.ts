import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// These tests prove that no order screen prints the stored unit value ("t oz").
// A component turns a stored unit into its symbol with `unitSymbol`, or hands it
// to `formatWeight`, which does so. The scan reads every non-test source file
// under `app/admin/orders/` and reports a stored unit printed in a template, in
// a `unit` prop or in JSX braces. It does not follow a local variable or a
// helper function; the rendered tests hold those places.
const ROOT = path.join(import.meta.dirname, '..')

// Files that read a stored unit and do not print it. Each one is a value that
// is sent or kept, so it must stay "t oz".
const VALUES = new Map([
  ['_lib/format.ts', 'the formatter itself, where the symbol is made'],
  ['_lib/createOrder.ts', 'builds the lot body the order is created with'],
  ['_components/CreateOrderDrawer/LotRowCard.tsx', 'the unit select value, labelled by UNITS'],
])

function sources(dir: string = ROOT): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'tests' && entry.name !== 'node_modules') out.push(...sources(full))
    } else if (/\.tsx?$/.test(entry.name) && !/\.(test|e2e)\.tsx?$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join('/')
const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length

// A read of a stored unit: `x.unit`, `x?.unit`, `x['unit']`, `x["unit"]` and
// `x?.['unit']`.
const READ = String.raw`(?:[\w)\]]\??\.unit\b|\[\s*['"]unit['"]\s*\])`

// A template placeholder that reads a stored unit and does not call unitSymbol.
const TEMPLATE_READ = new RegExp(String.raw`\$\{(?![^}]*unitSymbol\()[^}]*${READ}[^}]*\}`, 'g')
// A `unit=` prop whose value reads a stored unit and does not call unitSymbol.
const PROP_READ = new RegExp(String.raw`\bunit=\{(?![^}]*unitSymbol\()[^}]*${READ}[^}]*\}`, 'g')
// A JSX expression that is only a read of a stored unit, with an optional
// fallback: `{row.unit}`, `{lot?.unit ?? ''}`, `{row['unit']}`.
const JSX_READ = new RegExp(
  String.raw`\{\s*[\w.?]*(?:\.unit\b|\[\s*['"]unit['"]\s*\])(?:\s*(?:\?\?|\|\|)\s*(?:'[^']*'|"[^"]*"|[\w.]+))?\s*\}`,
  'g'
)
// A call to formatWeight, which makes the symbol itself.
const FORMAT_WEIGHT = /formatWeight\((?:[^()]|\([^()]*\))*\)/g

const matches = (text: string, pattern: RegExp): number[] =>
  [...text.matchAll(pattern)].map((match) => lineOf(text, match.index ?? 0))

const readsStoredUnit = (text: string): boolean =>
  new RegExp(READ).test(text.replace(FORMAT_WEIGHT, ''))

const offenders = (find: (text: string) => number[]): string[] =>
  sources()
    .filter((file) => !VALUES.has(rel(file)))
    .flatMap((file) => {
      const text = readFileSync(file, 'utf8')
      return [...new Set(find(text))].map((line) => `${rel(file)}:${line}`)
    })

describe('the scan for a stored unit that a screen prints', () => {
  it('finds a stored unit printed straight after a figure', () => {
    expect(matches('`${row.pre_melt} ${row.unit}`', TEMPLATE_READ)).toEqual([1])
    expect(matches("`${lot.post_melt} ${lot.unit ?? ''}`", TEMPLATE_READ)).toEqual([1])
    expect(matches('`${row.pre_melt} ${unitSymbol(row.unit)}`', TEMPLATE_READ)).toEqual([])
    expect(matches('`${n} g`', TEMPLATE_READ)).toEqual([])
  })

  it('finds a stored unit read with an optional chain in a template', () => {
    expect(matches('`${lot?.post_melt} ${lot?.unit}`', TEMPLATE_READ)).toEqual([1])
    expect(matches('`${unitSymbol(lot?.unit)}`', TEMPLATE_READ)).toEqual([])
  })

  it('finds a stored unit read with brackets in a template', () => {
    expect(matches("`${row['unit']}`", TEMPLATE_READ)).toEqual([1])
    expect(matches('`${row["unit"]}`', TEMPLATE_READ)).toEqual([1])
    expect(matches("`${unitSymbol(row['unit'])}`", TEMPLATE_READ)).toEqual([])
  })

  it('finds a stored unit passed straight to a unit prop', () => {
    expect(matches('<Cell unit={row.original.lot.unit} />', PROP_READ)).toEqual([1])
    expect(matches('<Cell unit={unitSymbol(row.original.lot.unit)} />', PROP_READ)).toEqual([])
    expect(matches('<Cell unit="%" />', PROP_READ)).toEqual([])
  })

  it('finds a stored unit read with an optional chain or brackets in a unit prop', () => {
    expect(matches('<Cell unit={row?.unit} />', PROP_READ)).toEqual([1])
    expect(matches("<Cell unit={row['unit']} />", PROP_READ)).toEqual([1])
    expect(matches('<Cell unit={row["unit"]} />', PROP_READ)).toEqual([1])
  })

  it('finds a stored unit printed as a JSX expression', () => {
    expect(matches('<span>{row.unit}</span>', JSX_READ)).toEqual([1])
    expect(matches('<span>{lot.unit}</span>', JSX_READ)).toEqual([1])
    expect(matches("<span>{lot.unit ?? ''}</span>", JSX_READ)).toEqual([1])
  })

  it('finds a stored unit printed as a JSX expression with an optional chain or brackets', () => {
    expect(matches("<span>{lot?.unit ?? ''}</span>", JSX_READ)).toEqual([1])
    expect(matches("<span>{row['unit']}</span>", JSX_READ)).toEqual([1])
    expect(matches('<span>{row["unit"]}</span>', JSX_READ)).toEqual([1])
  })

  it('does not report a symbol, a call to formatWeight or an object that carries the unit', () => {
    expect(matches('<span>{unitSymbol(row.unit)}</span>', JSX_READ)).toEqual([])
    expect(matches('<span>{formatWeight(lot.post_melt, lot.unit)}</span>', JSX_READ)).toEqual([])
    expect(matches('set({ unit: row.unit })', JSX_READ)).toEqual([])
  })

  it('reports the line of a stored unit printed in a file that calls unitSymbol elsewhere', () => {
    const source = [
      'const a = <b>{unitSymbol(row.unit)}</b>',
      'const b = <span>{lot.unit}</span>',
      'const c = `${row.pre_melt} ${unitSymbol(row.unit)}`',
      'const d = `${row.pre_melt} ${row.unit}`',
    ].join('\n')
    // Line 4 shows in both scans: a template placeholder is also a JSX-style brace pair.
    expect(matches(source, JSX_READ)).toEqual([2, 4])
    expect(matches(source, TEMPLATE_READ)).toEqual([4])
  })

  it('reads a stored unit outside formatWeight', () => {
    expect(readsStoredUnit('const unit = lot.lot.unit')).toBe(true)
    expect(readsStoredUnit('const unit = lot?.unit')).toBe(true)
    expect(readsStoredUnit("const unit = lot['unit']")).toBe(true)
    expect(readsStoredUnit('const unit = lot["unit"]')).toBe(true)
    expect(readsStoredUnit('formatWeight(lot.post_melt, lot.unit)')).toBe(false)
    expect(readsStoredUnit('formatWeight(a(b), lot.unit) + lot.unit')).toBe(true)
  })

  it('knows every file that is allowed to read a stored unit', () => {
    for (const file of VALUES.keys()) expect(existsSync(path.join(ROOT, file))).toBe(true)
  })
})

describe('no order screen prints a stored unit value', () => {
  it('no template prints a stored unit beside a figure', () => {
    expect(offenders((text) => matches(text, TEMPLATE_READ))).toEqual([])
  })

  it('no unit prop is handed a stored unit as it is', () => {
    expect(offenders((text) => matches(text, PROP_READ))).toEqual([])
  })

  it('no JSX expression prints a stored unit as it is', () => {
    expect(offenders((text) => matches(text, JSX_READ))).toEqual([])
  })

  it('a file that reads a stored unit makes its symbol with unitSymbol', () => {
    const lacking = offenders((text) =>
      readsStoredUnit(text) && !text.includes('unitSymbol(') ? [1] : []
    )
    expect(lacking).toEqual([])
  })
})
