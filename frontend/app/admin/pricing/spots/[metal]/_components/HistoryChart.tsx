import { CHART_RANGES, LineChart, type ChartDomain } from '@dorado/components'
import type { SpotCandleRange, SpotCandleSpan } from '@dorado/contracts'

import { formatMoney } from '../../../_lib'
import { disabledRanges, formatAxisMoney, formatChartStamp } from '../../_lib'
import { RANGE_TITLES } from '../_lib'

export type HistoryChartProps = {
  metalId: string
  range: SpotCandleRange
  ranges: SpotCandleSpan[]
  closes: number[]
  domain: ChartDomain
  className?: string
  onRangeChange: (range: SpotCandleRange) => void
}

export function HistoryChart({
  metalId,
  range,
  ranges,
  closes,
  domain,
  className,
  onRangeChange,
}: HistoryChartProps) {
  return (
    <LineChart
      title={`${metalId} spot, ${RANGE_TITLES[range]}`}
      label={`${metalId} bid, ${RANGE_TITLES[range]}`}
      labels={[]}
      domain={domain}
      series={[{ label: `${metalId} bid`, data: closes }]}
      yAxis
      yFormat={formatAxisMoney}
      tooltipTitle={(x) => formatChartStamp(x)}
      tooltipValue={formatMoney}
      range={range}
      rangeOptions={CHART_RANGES}
      rangeDisabled={disabledRanges(ranges)}
      onRangeChange={(next) => onRangeChange(next as SpotCandleRange)}
      className={className}
    />
  )
}
