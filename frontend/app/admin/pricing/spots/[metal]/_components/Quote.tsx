import { Amount, Text } from '@dorado/components'
import type { MetalSpot } from '@dorado/contracts'

import { changeTone, formatChange } from '../../_lib'

const USD = { style: 'currency', currency: 'USD' } as const

function Money({ value, tag }: { value: number | null; tag: 'stat-xs' | 'stat-sm' }) {
  return value == null ? (
    <Text variant="stat-sm">—</Text>
  ) : (
    <Amount tag={tag} value={value} format={USD} />
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-end gap-xs">
      <Text variant="micro" emphasis="subtle">
        {label}
      </Text>
      {children}
    </div>
  )
}

function Figure({
  label,
  value,
  dollars,
  pct,
  align,
}: {
  label: string
  value: number | null
  dollars: number | null
  pct: number | null
  align: 'start' | 'end'
}) {
  return (
    <div className={align === 'end' ? 'flex flex-col items-end gap-3xs' : 'flex flex-col gap-3xs'}>
      <Text variant="micro" emphasis="subtle">
        {label}
      </Text>
      <Money value={value} tag="stat-sm" />
      <Text variant="small-medium" className={changeTone(dollars)}>
        {formatChange(dollars, pct, true)}
      </Text>
    </div>
  )
}

export function Quote({ metal, layout }: { metal: MetalSpot; layout: 'desktop' | 'mobile' }) {
  if (layout === 'mobile') {
    return (
      <div className="flex justify-between gap-md">
        <Figure
          label="Bid"
          value={metal.bid}
          dollars={metal.bid_dollar_change}
          pct={metal.bid_percent_change}
          align="start"
        />
        <Figure
          label="Ask"
          value={metal.ask}
          dollars={metal.ask_dollar_change}
          pct={metal.ask_percent_change}
          align="end"
        />
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2xs">
      <Row label="Bid">
        <Money value={metal.bid} tag="stat-xs" />
      </Row>
      <Row label="Spot">
        <Money value={metal.ask} tag="stat-xs" />
      </Row>
      <Row label="Velocity">
        <Text variant="small-medium" className={changeTone(metal.bid_dollar_change)}>
          {formatChange(metal.bid_dollar_change, metal.bid_percent_change, true)}
        </Text>
      </Row>
    </div>
  )
}
