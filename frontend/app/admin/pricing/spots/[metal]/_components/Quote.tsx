import { Amount, Text } from '@dorado/components'
import type { MetalSpot } from '@dorado/contracts'

import { changeTone, formatChange } from '../../_lib'

const USD = { style: 'currency', currency: 'USD' } as const

function Side({
  label,
  value,
  dollars,
  pct,
  end,
}: {
  label: string
  value: number | null
  dollars: number | null
  pct: number | null
  end?: boolean
}) {
  return (
    <div
      className={end ? 'flex flex-1 flex-col items-end gap-3xs' : 'flex flex-1 flex-col gap-3xs'}
    >
      <Text variant="micro" emphasis="subtle">
        {label}
      </Text>
      {value == null ? (
        <Text variant="stat-sm">—</Text>
      ) : (
        <Amount tag="stat-sm" value={value} format={USD} />
      )}
      <Text variant="small-medium" className={changeTone(dollars)}>
        {formatChange(dollars, pct, true)}
      </Text>
    </div>
  )
}

// Quote 421:1452. Desktop is fixed at 304 px (breakpoint/xs); mobile fills its row.
export function Quote({ metal, layout }: { metal: MetalSpot; layout: 'desktop' | 'mobile' }) {
  return (
    <div className={layout === 'desktop' ? 'flex w-(--breakpoint-xs) gap-md' : 'flex gap-md'}>
      <Side
        label="Bid"
        value={metal.bid}
        dollars={metal.bid_dollar_change}
        pct={metal.bid_percent_change}
      />
      <Side
        label="Ask"
        value={metal.ask}
        dollars={metal.ask_dollar_change}
        pct={metal.ask_percent_change}
        end
      />
    </div>
  )
}
