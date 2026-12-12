'use client'

import * as React from 'react'
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip as ChartTooltip,
} from 'chart.js'
import { Bar, Doughnut, Line } from 'react-chartjs-2'

import { Chip } from '../chip/Chip'
import { cn } from '../cn'
import { rovingIndex, rovingKeyDown } from '../hooks/roving'

ChartJS.register(
  ArcElement,
  BarElement,
  CategoryScale,
  Filler,
  LinearScale,
  LineElement,
  PointElement,
  ChartTooltip
)

function tokenColor(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}
const C = {
  get fg() {
    return tokenColor('--color-foreground', '#f6f7f9')
  },
  get mutedForeground() {
    return tokenColor('--color-muted-foreground', '#9499a4')
  },
  get subtle() {
    return tokenColor('--color-subtle', '#b8bcc4')
  },
  get border() {
    return tokenColor('--color-border', '#2c2f35')
  },
  get borderStrong() {
    return tokenColor('--color-border-strong', '#3f434b')
  },
  get muted() {
    return tokenColor('--color-muted', '#1e2024')
  },
  get highest() {
    return tokenColor('--color-highest', '#191b1f')
  },
  get card() {
    return tokenColor('--color-card', '#101114')
  },
  get primary() {
    return tokenColor('--color-primary', '#fafafa')
  },
  get success() {
    return tokenColor('--color-success', '#3ecc89')
  },
  get destructive() {
    return tokenColor('--color-destructive', '#ec5165')
  },
}

export type ChartDomain = {
  x: number[]
  min: number
  max: number
  format?: (value: number) => string
}

export function axisScales(
  yAxis: boolean,
  yFormat?: (value: number) => string,
  domain?: ChartDomain
) {
  return {
    x: {
      ...(domain ? { type: 'linear' as const, min: domain.min, max: domain.max } : {}),
      grid: { display: false },
      ticks: {
        color: C.mutedForeground,
        font: { size: 12 },
        ...(domain?.format
          ? { callback: (value: string | number) => domain.format?.(Number(value)) }
          : {}),
      },
      border: { display: false },
    },
    y: {
      grid: { color: C.border },
      ticks: {
        display: yAxis,
        color: C.subtle,
        font: { size: 12 },
        ...(yFormat ? { callback: (value: string | number) => yFormat(Number(value)) } : {}),
      },
      border: { display: false },
      // The y axis hugs its labels (57:60, 2026-10-16): chart.js measures the
      // ticks; only a hidden axis is pinned to zero.
      afterFit: (scale: { width: number }) => {
        if (!yAxis) scale.width = 0
      },
    },
  }
}

const baseOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { display: false } },
} as const

export type Series = { label: string; data: number[] }

type TooltipItem = {
  parsed: { x: number | null; y: number | null }
  dataset: { label?: string }
}

export function tooltipOptions(title: (x: number) => string, value: (y: number) => string) {
  return {
    backgroundColor: C.highest,
    borderColor: C.border,
    borderWidth: 1,
    cornerRadius: 4,
    padding: { x: 12, y: 8 },
    titleColor: C.mutedForeground,
    titleFont: { size: 12, weight: 'normal' as const },
    titleMarginBottom: 2,
    bodyColor: C.fg,
    bodyFont: { size: 13 },
    bodySpacing: 2,
    usePointStyle: true,
    boxWidth: 8,
    boxHeight: 8,
    callbacks: {
      title: (items: TooltipItem[]) => {
        const x = items[0]?.parsed.x
        return x == null ? '' : title(x)
      },
      label: (item: TooltipItem) =>
        item.parsed.y == null
          ? (item.dataset.label ?? '')
          : `${item.dataset.label ?? ''} · ${value(item.parsed.y)}`,
    },
  }
}

type ChartBaseProps = {
  labels: string[]
  series: Series[]
  label: string
  title?: string
  className?: string
}

export const CHART_RANGES = ['1D', '1W', '1M', '1Y'] as const

type AxisChartProps = ChartBaseProps & {
  yAxis?: boolean
  yFormat?: (value: number) => string
  domain?: ChartDomain
  range?: string
  onRangeChange?: (range: string) => void
  rangeOptions?: readonly string[]
  rangeDisabled?: readonly string[]
  tooltipTitle?: (x: number) => string
  tooltipValue?: (y: number) => string
  points?: boolean
}

export function linePoints({
  points,
  primary,
  count,
}: {
  points: boolean
  primary: boolean
  count: number
}) {
  if (points) {
    return {
      pointRadius: Array.from({ length: count }, () => 4),
      pointHoverRadius: 6,
      pointBorderWidth: 2,
      pointHoverBorderWidth: 2,
      pointBorderColor: C.card,
    }
  }
  return {
    pointRadius: primary
      ? Array.from({ length: count }, (_, idx) => (idx === count - 1 ? 4 : 0))
      : 0,
    pointBorderWidth: 0,
  }
}

function ChartRange({
  value,
  onChange,
  options,
  disabled = [],
}: {
  value?: string
  onChange: (range: string) => void
  options: readonly string[]
  disabled?: readonly string[]
}) {
  const stop = rovingIndex(
    [...options],
    (o) => o === value,
    (o) => !disabled.includes(o)
  )
  return (
    <div
      role="radiogroup"
      aria-label="Range"
      onKeyDown={rovingKeyDown('[role="radio"]:not(:disabled)', {
        select: true,
        orientation: 'horizontal',
      })}
      className="flex w-full flex-wrap items-center gap-xs"
    >
      {options.map((option, index) => (
        <Chip
          key={option}
          role="radio"
          label={option}
          selected={option === value}
          disabled={disabled.includes(option)}
          tabIndex={index === stop ? 0 : -1}
          onClick={() => onChange(option)}
        />
      ))}
    </div>
  )
}

function ChartCard({
  title,
  className,
  range,
  children,
}: {
  title?: string
  className?: string
  range?: React.ReactNode
  children: React.ReactNode
}) {
  if (!title) {
    return (
      <div className={cn('relative flex h-full w-full flex-col gap-md', className)}>
        {range}
        {children}
      </div>
    )
  }
  return (
    <div
      className={cn(
        'flex h-full w-full flex-col gap-md rounded-lg border border-border bg-card p-md',
        className
      )}
    >
      <h3 className="text-h5 text-foreground">{title}</h3>
      {range}
      {children}
    </div>
  )
}

function rangeSlot({
  range,
  onRangeChange,
  rangeOptions = CHART_RANGES,
  rangeDisabled,
}: Pick<AxisChartProps, 'range' | 'onRangeChange' | 'rangeOptions' | 'rangeDisabled'>) {
  if (!onRangeChange) return undefined
  return (
    <ChartRange
      value={range}
      onChange={onRangeChange}
      options={rangeOptions}
      disabled={rangeDisabled}
    />
  )
}

function LineSeriesChart({
  labels,
  series,
  label,
  title,
  className,
  area,
  yAxis = false,
  yFormat,
  domain,
  range,
  onRangeChange,
  rangeOptions,
  rangeDisabled,
  tooltipTitle,
  tooltipValue,
  points = false,
}: AxisChartProps & { area: boolean }) {
  const tooltip = tooltipTitle
    ? {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: {
          ...baseOptions.plugins,
          tooltip: tooltipOptions(tooltipTitle, tooltipValue ?? String),
        },
      }
    : {}
  return (
    <ChartCard
      title={title}
      className={className}
      range={rangeSlot({ range, onRangeChange, rangeOptions, rangeDisabled })}
    >
      <div className="relative min-h-50 w-full flex-1">
        <Line
          aria-label={label}
          role="img"
          options={{ ...baseOptions, ...tooltip, scales: axisScales(yAxis, yFormat, domain) }}
          data={{
            labels: domain ? undefined : labels,
            datasets: series.map((s, i) => ({
              ...s,
              data: domain ? s.data.map((y, idx) => ({ x: domain.x[idx], y })) : s.data,
              borderColor: i === 0 ? C.primary : C.mutedForeground,
              backgroundColor: area
                ? 'color-mix(in srgb, var(--color-primary) 8%, transparent)'
                : 'transparent',
              fill: area,
              borderWidth: area ? 1.5 : 2,
              pointBackgroundColor: i === 0 ? C.primary : C.mutedForeground,
              ...linePoints({ points, primary: i === 0, count: s.data.length }),
              tension: 0.25,
            })),
          }}
        />
      </div>
    </ChartCard>
  )
}

export function LineChart(props: AxisChartProps) {
  return <LineSeriesChart {...props} area={false} />
}

export function AreaChart(props: ChartBaseProps) {
  return <LineSeriesChart {...props} area />
}

export function BarChart({
  labels,
  series,
  label,
  title,
  className,
  yAxis = false,
  range,
  onRangeChange,
  rangeOptions,
}: AxisChartProps) {
  return (
    <ChartCard
      title={title}
      className={className}
      range={rangeSlot({ range, onRangeChange, rangeOptions })}
    >
      <div className="relative min-h-50 w-full flex-1">
        <Bar
          aria-label={label}
          role="img"
          options={{ ...baseOptions, scales: axisScales(yAxis) }}
          data={{
            labels,
            datasets: series.map((s, i) => ({
              ...s,
              backgroundColor:
                i === 0
                  ? s.data.map((_, idx) => (idx === s.data.length - 1 ? C.primary : C.borderStrong))
                  : C.mutedForeground,
              borderRadius: { topLeft: 4, topRight: 4, bottomLeft: 0, bottomRight: 0 },
            })),
          }}
        />
      </div>
    </ChartCard>
  )
}

export function DonutChart({
  labels,
  data,
  label,
  className,
}: {
  labels: string[]
  data: number[]
  label: string
  className?: string
}) {
  const palette = [C.primary, C.mutedForeground, C.muted]
  return (
    <div className={cn('relative h-48 w-full', className)}>
      <Doughnut
        aria-label={label}
        role="img"
        options={{ ...baseOptions, cutout: '72%' }}
        data={{
          labels,
          datasets: [{ data, backgroundColor: palette.slice(0, data.length), borderWidth: 0 }],
        }}
      />
    </div>
  )
}

export function Sparkline({
  data,
  label,
  direction,
  domain,
  className,
}: {
  data: number[]
  label: string
  direction?: 'up' | 'down'
  domain?: ChartDomain
  className?: string
}) {
  const up = direction ? direction === 'up' : data.length > 1 && data[data.length - 1] >= data[0]
  return (
    <div className={cn('relative h-10 w-30', className)}>
      <Line
        aria-label={label}
        role="img"
        options={{
          ...baseOptions,
          scales: {
            x: domain
              ? { type: 'linear' as const, display: false, min: domain.min, max: domain.max }
              : { display: false },
            y: { display: false },
          },
          plugins: { legend: { display: false }, tooltip: { enabled: false } },
        }}
        data={{
          labels: domain ? undefined : data.map((_, i) => String(i)),
          datasets: [
            {
              data: domain ? data.map((y, idx) => ({ x: domain.x[idx], y })) : data,
              borderColor: up ? C.success : C.destructive,
              borderWidth: 1.5,
              pointRadius: 0,
              tension: 0.3,
            },
          ],
        }}
      />
    </div>
  )
}
