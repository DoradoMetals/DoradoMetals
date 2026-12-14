// What a scrap line is called, from its purity (ruling 177, staging fixes 2026-12-13 item 12).
//
// The name is the nearest standard in metals.purity_labels whose distance to the line's purity is
// within that standard's own `tolerance` - a plain abs(label.purity - line.purity) <= tolerance -
// and reads "<label> <metal>", for instance "14K Gold". A tolerance is half the distance to that
// metal's next standard, capped at 0.03. A scrap line with no standard in reach is "Scrap <metal>",
// never the bare metal name. Bullion keeps its product name and is not in this table.
//
// Each row is one scrap line, the name it must read, and why. The same rows run against every
// statement that names a line from its purity: orders/lots view_for.sql, orders/lots
// adopt_assay_proposal.sql and orders view.sql.
export type PurityName = {
  says: string
  metal_id: 'Gold' | 'Silver'
  purity: number | null
  named: string
}

export const PURITY_NAMES: readonly PurityName[] = [
  {
    says: '0.563 is the 14K standard entered at three places, 0.0203 under 0.5833',
    metal_id: 'Gold',
    purity: 0.563,
    named: '14K Gold',
  },
  {
    says: '0.396 is half a karat under 10K (0.4167)',
    metal_id: 'Gold',
    purity: 0.396,
    named: '10K Gold',
  },
  {
    says: '0.896 is half a karat under 22K (0.9167)',
    metal_id: 'Gold',
    purity: 0.896,
    named: '22K Gold',
  },
  { says: '0.730 is 0.02 under 18K', metal_id: 'Gold', purity: 0.73, named: '18K Gold' },
  {
    says: '0.5533 is exactly 0.03 under 14K, the edge of its reach',
    metal_id: 'Gold',
    purity: 0.5533,
    named: '14K Gold',
  },
  {
    says: '0.550 is 0.0333 under 14K, just out of reach',
    metal_id: 'Gold',
    purity: 0.55,
    named: 'Scrap Gold',
  },
  {
    says: '0.650 sits between 14K and 18K and reaches neither',
    metal_id: 'Gold',
    purity: 0.65,
    named: 'Scrap Gold',
  },
  {
    says: '0.5833 is the 14K standard itself',
    metal_id: 'Gold',
    purity: 0.5833,
    named: '14K Gold',
  },
  {
    says: 'no purity recorded means no standard in reach',
    metal_id: 'Gold',
    purity: null,
    named: 'Scrap Gold',
  },
  {
    says: '0.059 silver is the case migration 176 bounded: no label, not .800',
    metal_id: 'Silver',
    purity: 0.059,
    named: 'Scrap Silver',
  },
  {
    says: '0.925 is Sterling, whose own reach is the narrower 0.0125',
    metal_id: 'Silver',
    purity: 0.925,
    named: 'Sterling Silver',
  },
]
