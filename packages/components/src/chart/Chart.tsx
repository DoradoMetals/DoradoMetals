'use client'

import * as React from 'react'
import {
  areaY,
  barY,
  defineChart,
  dot,
  group,
  lineY,
  type ChartPoint,
  type ChartPositionScaleOptions,
  type ChartTheme,
  type ChartTooltipContent,
} from '@tanstack/charts'
import { d3Curve } from '@tanstack/charts/d3/shape'
import { decorative } from '@tanstack/charts/mark/decorative'
import { pie, polar, radialArc } from '@tanstack/charts/polar'
import { scaleBand } from '@tanstack/charts/scales/band'
import { scaleLinear } from '@tanstack/charts/scales/linear'
import { scalePoint } from '@tanstack/charts/scales/point'
import { tooltip } from '@tanstack/charts/tooltip'
import { Chart } from '@tanstack/react-charts/tooltip'
import { curveMonotoneX } from 'd3-shape'

import { Chip } from '../chip/Chip'
import { cn } from '../cn'
import { rovingIndex, rovingKeyDown } from '../hooks/roving'

// Theme tokens, painted as CSS variables: the SVG resolves them, so a theme
// switch repaints without a rebuild and no hex value lives in this file.
const C = {
  fg: 'var(--color-foreground)',
  mutedForeground: 'var(--color-muted-foreground)',
  border: 'var(--color-border)',
  borderStrong: 'var(--color-border-strong)',
  muted: 'var(--color-muted)',
  card: 'var(--color-card)',
  primary: 'var(--color-primary)',
  success: 'var(--color-success)',
  destructive: 'var(--color-destructive)',
} as const

const theme: Partial<ChartTheme> = {
  foreground: C.fg,
  muted: C.mutedForeground,
  grid: C.border,
  background: 'transparent',
  palette: [C.primary, C.mutedForeground, C.muted],
  // The hovered value (1102:10): a solid 6 px dot in the series colour. The
  // ring takes one fill for every series and strokes in the series colour, so
  // a 3 px radius under a 6 px stroke paints the solid dot; without it the
  // fill falls back to the system Canvas colour, not a token.
  focusRing: { radius: 3, strokeWidth: 6, fill: C.card },
}

const smooth = d3Curve(curveMonotoneX)

// The area fill baseline over data with an extent: far below it, so the y scale
// clamps it to the bottom of its rounded domain, which is the lowest gridline.
const AREA_BASELINE = Number.MIN_SAFE_INTEGER

// The y extent of the finite plotted values, widened as TanStack widens a flat
// series, so the scale can be built here with its baseline clamped.
function yExtentOf(all: number[]): [number, number] | undefined {
  const values = all.filter(Number.isFinite)
  if (!values.length) return undefined
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (min === max) {
    if (min === 0) return [0, 1]
    const offset = Math.abs(min) * 0.05
    min -= offset
    max += offset
  }
  return [min, max]
}

export type ChartDomain = {
  x: number[]
  min: number
  max: number
  format?: (value: number) => string
}

export type Series = { label: string; data: number[] }

// One plotted value. `x` is the index into `labels`, or the domain x; `slot`
// is the series position, which picks the paint.
type Row = { series: string; slot: number; index: number; x: number; y: number }

function seriesRows(series: Series[], domain?: ChartDomain): Row[][] {
  return series.map((s, slot) =>
    s.data.map((y, index) => ({
      series: s.label,
      slot,
      index,
      x: domain ? domain.x[index] : index,
      y,
    }))
  )
}

function seriesColor(slot: number): string {
  return slot === 0 ? C.primary : C.mutedForeground
}

// The x tick labels: the label at a category index, or the domain's format.
function xLabel(labels: string[], domain?: ChartDomain): (x: number) => string {
  if (domain) return domain.format ?? String
  return (x) => labels[x] ?? ''
}

const tickLabels = { fontSize: 12, opacity: 1 } as const

// One x label per this many pixels of chart width: three at a 390 px phone,
// eight at a 1440 px desktop, never so close that two labels touch.
const X_TICK_PITCH = 160
const X_TICK_MIN = 3
const X_TICK_MAX = 8

/**
 * The x tick values for a domain chart of the given width: evenly spaced
 * across the domain, each centred in its own slice so no label sits on the
 * plot edge. TanStack's own ticks on an epoch domain thin to one label at
 * phone width.
 */
export function xTickValues(domain: Pick<ChartDomain, 'min' | 'max'>, width: number): number[] {
  const span = domain.max - domain.min
  if (!(span > 0)) return [domain.min]
  const count = Math.min(X_TICK_MAX, Math.max(X_TICK_MIN, Math.floor(width / X_TICK_PITCH)))
  return Array.from({ length: count }, (_, i) => domain.min + (span * (i + 0.5)) / count)
}

/**
 * The y tick labels paint in the subtle token, the x labels in muted (57:60).
 * TanStack 1.5.0 has one tick label colour for every axis, so this reaches its
 * `data-ts-key` hooks with CSS; the `Chart.test.tsx` y-label test guards it.
 */
export const Y_TICK_LABELS = "[&_[data-ts-key^='y-tick-label']]:fill-subtle"

/**
 * The positional scales. x carries labels and no grid; y carries the grid
 * and, when `yAxis`, its labels. TanStack measures the y labels and sizes the
 * margin to them; a hidden axis takes no margin (57:60 Y axis 1036:2548).
 */
export function axisScales(
  yAxis: boolean,
  yFormat?: (value: number) => string,
  domain?: ChartDomain,
  labels: string[] = [],
  width?: number,
  yExtent?: [number, number]
) {
  // Category x is the label index; a domain x formats through the domain.
  const xFormat = domain ? domain.format : xLabel(labels)
  const xValues = domain && width ? { values: xTickValues(domain, width) } : {}
  const x = {
    scale: domain
      ? scaleLinear().domain([domain.min, domain.max])
      : () => scalePoint<number>().padding(0.5),
    axis: {
      line: false,
      ticks: { line: false as const, ...xValues, ...(xFormat ? { format: xFormat } : {}) },
      tickLabels,
    },
  }
  const y = {
    scale: yExtent ? scaleLinear().domain(yExtent).clamp(true) : scaleLinear,
    nice: true,
    grid: { stroke: C.border, strokeOpacity: 1 },
    axis: yAxis
      ? {
          line: false,
          ticks: { line: false as const, ...(yFormat ? { format: yFormat } : {}) },
          tickLabels,
        }
      : (false as const),
  }
  return { x, y } satisfies {
    x: ChartPositionScaleOptions<number>
    y: ChartPositionScaleOptions<number>
  }
}

/** The tooltip: the formatted x as its title, one row per series. */
export function tooltipContent(title: (x: number) => string, value: (y: number) => string) {
  return (points: readonly ChartPoint<Row>[]): ChartTooltipContent => {
    const first = points[0]
    // Series order, the primary first: TanStack hands the points over in
    // visual (value) order, which reshuffles the rows as the lines cross.
    const ordered = [...points].sort((a, b) => a.datum.slot - b.datum.slot)
    return {
      title: first ? title(Number(first.xValue)) : '',
      rows: ordered.map((p) => ({
        label: p.datum.series,
        value: value(Number(p.yValue)),
        color: seriesColor(p.datum.slot),
      })),
    }
  }
}

// The tooltip surface (57:60): the highest token, a 1 px border, 4 px corners,
// 12 by 8 padding. A custom body makes TanStack drop its own card styling
// (transparent, unpadded), so the surface lives on the body itself.
const TOOLTIP_SURFACE = 'rounded-sm border border-border bg-highest px-sm py-xs'

export function ChartTooltipBody({ content }: { content: ChartTooltipContent | string }) {
  if (typeof content === 'string')
    return <p className={cn(TOOLTIP_SURFACE, 'text-small text-foreground')}>{content}</p>
  return (
    <div className={cn(TOOLTIP_SURFACE, 'flex flex-col gap-0.5')}>
      {content.title ? <p className="text-micro text-muted-foreground">{content.title}</p> : null}
      <ul className="flex flex-col gap-0.5">
        {content.rows.map((row) => (
          <li key={row.label} className="flex items-center gap-xs text-small text-foreground">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ background: row.color }}
            />
            {row.value ? `${row.label} · ${row.value}` : row.label}
          </li>
        ))}
      </ul>
    </div>
  )
}

function renderTooltipBody({ content }: { content: ChartTooltipContent | string }) {
  return <ChartTooltipBody content={content} />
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

/**
 * Chart Point radii (1102:10): with `points`, every value gets a 4 px point
 * ringed in the card, 6 px on hover; without, only the primary series' latest
 * value is marked.
 */
const POINT_HOVER_RADIUS = 6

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
      pointHoverRadius: POINT_HOVER_RADIUS,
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

// The plot box: fills the card, never shorter than the 200 px Figma plot. The
// chart takes its height from it.
function Plot({ children }: { children: React.ReactNode }) {
  return <div className="relative min-h-50 w-full flex-1">{children}</div>
}

const fill = { height: '100%' } as const

function lineMarks(
  rows: Row[],
  { area, points, baseline }: { area: boolean; points: boolean; baseline: number }
) {
  const slot = rows[0]?.slot ?? 0
  const color = seriesColor(slot)
  const radii = linePoints({ points, primary: slot === 0, count: rows.length })
  const radius = (d: Row) =>
    Array.isArray(radii.pointRadius) ? (radii.pointRadius[d.index] ?? 0) : radii.pointRadius
  const line = lineY(rows, {
    id: `line-${slot}`,
    x: 'x',
    y: 'y',
    z: 'series',
    stroke: color,
    strokeWidth: area ? 1.5 : 2,
    curve: smooth,
  })
  const marker = dot(rows, {
    id: `points-${slot}`,
    x: 'x',
    y: 'y',
    z: 'series',
    r: radius,
    fill: color,
    stroke: C.card,
    strokeWidth: radii.pointBorderWidth,
    states: points
      ? [{ when: { focus: 'primary' as const }, style: { r: POINT_HOVER_RADIUS } }]
      : undefined,
  })
  const shade = area
    ? [
        decorative(
          areaY(rows, {
            id: `area-${slot}`,
            x: 'x',
            y1: baseline,
            y2: 'y',
            z: 'series',
            fill: C.primary,
            fillOpacity: 0.08,
            curve: smooth,
          })
        ),
      ]
    : []
  // With points on, the points own focus and grow on hover; otherwise the line does.
  return [...shade, ...(points ? [decorative(line), marker] : [line, decorative(marker)])]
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
  const definition = React.useMemo(() => {
    const rows = seriesRows(series, domain)
    const values = rows.flat().map((r) => r.y)
    const extent = yExtentOf(values)
    // With no finite value there is no extent to clamp to: the baseline would
    // join the inferred domain, so it is zero instead.
    const baseline = extent ? AREA_BASELINE : 0
    const marks = rows.flatMap((r) => lineMarks(r, { area, points, baseline }))
    return defineChart({
      // Responsive: the x tick values follow the rendered width.
      chart: ({ width }) => ({
        marks,
        scales: axisScales(yAxis, yFormat, domain, labels, width, extent),
        theme,
      }),
      // A titled tooltip reads every series at the hovered x (index mode).
      ...(tooltipTitle
        ? { focus: 'group-x' as const, maxFocusDistance: Number.POSITIVE_INFINITY }
        : {}),
      tooltip: {
        use: tooltip,
        content: tooltipContent(tooltipTitle ?? xLabel(labels, domain), tooltipValue ?? String),
      },
    })
  }, [series, domain, labels, area, points, yAxis, yFormat, tooltipTitle, tooltipValue])
  return (
    <ChartCard
      title={title}
      className={className}
      range={rangeSlot({ range, onRangeChange, rangeOptions, rangeDisabled })}
    >
      <Plot>
        <Chart
          definition={definition}
          ariaLabel={label}
          className={Y_TICK_LABELS}
          style={fill}
          renderTooltipBody={renderTooltipBody}
        />
      </Plot>
    </ChartCard>
  )
}

export function LineChart(props: AxisChartProps) {
  return <LineSeriesChart {...props} area={false} />
}

export function AreaChart(props: ChartBaseProps) {
  return <LineSeriesChart {...props} area />
}

function barFill(d: Row, count: number): string {
  if (d.slot !== 0) return C.mutedForeground
  return d.index === count - 1 ? C.primary : C.borderStrong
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
  const definition = React.useMemo(() => {
    const rows = seriesRows(series).flat()
    const count = series[0]?.data.length ?? 0
    const scales = axisScales(yAxis, undefined, undefined, labels)
    return defineChart({
      marks: [
        barY(rows, {
          x: 'x',
          y: 'y',
          z: 'series',
          fill: (d) => barFill(d, count),
          radius: [4, 4, 0, 0],
          layout: group(),
        }),
      ],
      scales: {
        ...scales,
        x: { ...scales.x, scale: () => scaleBand<number>().paddingInner(0.47).paddingOuter(0.235) },
      },
      theme,
      tooltip: {
        use: tooltip,
        content: tooltipContent(xLabel(labels), String),
      },
    })
  }, [series, labels, yAxis])
  return (
    <ChartCard
      title={title}
      className={className}
      range={rangeSlot({ range, onRangeChange, rangeOptions })}
    >
      <Plot>
        <Chart
          definition={definition}
          ariaLabel={label}
          className={Y_TICK_LABELS}
          style={fill}
          renderTooltipBody={renderTooltipBody}
        />
      </Plot>
    </ChartCard>
  )
}

const DONUT_PALETTE = [C.primary, C.mutedForeground, C.muted] as const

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
  const definition = React.useMemo(() => {
    const slices = pie(
      data.map((value, slot) => ({ name: labels[slot] ?? '', slot, value })),
      { value: 'value' }
    )
    return defineChart({
      marks: [
        polar({
          marks: [
            radialArc(slices, {
              innerRadius: ({ radius }) => radius * 0.72,
              fill: (d) => DONUT_PALETTE[d.slot] ?? C.muted,
              key: 'name',
            }),
          ],
          scales: { angle: null, radius: null },
        }),
      ],
      scales: { x: null, y: null },
      theme,
      tooltip: {
        use: tooltip,
        content: (points) => ({
          rows: points.map((p) => {
            const slice = slices[p.datumIndex]
            return {
              label: slice?.name ?? '',
              value: String(slice?.value ?? ''),
              color: DONUT_PALETTE[slice?.slot ?? 2] ?? C.muted,
            }
          }),
        }),
      },
    })
  }, [labels, data])
  return (
    <div className={cn('relative h-48 w-full', className)}>
      <Chart
        definition={definition}
        ariaLabel={label}
        style={fill}
        renderTooltipBody={renderTooltipBody}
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
  const definition = React.useMemo(() => {
    const [rows = []] = seriesRows([{ label, data }], domain)
    return defineChart({
      marks: [
        lineY(rows, {
          x: 'x',
          y: 'y',
          stroke: up ? C.success : C.destructive,
          strokeWidth: 1.5,
          curve: smooth,
        }),
      ],
      // No axes, no grid; without a domain the points sit evenly by index.
      scales: {
        x: { scale: domain ? scaleLinear().domain([domain.min, domain.max]) : scaleLinear },
        y: { scale: scaleLinear },
      },
      guides: false,
      margin: 1,
      pointer: false,
      keyboard: false,
      tooltip: false,
    })
  }, [data, domain, label, up])
  return (
    <div className={cn('relative h-10 w-30', className)}>
      <Chart definition={definition} ariaLabel={label} initialWidth={120} style={fill} />
    </div>
  )
}
