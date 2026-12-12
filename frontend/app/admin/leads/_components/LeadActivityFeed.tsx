'use client'

import * as React from 'react'
import { Button, Card, Skeleton, Text } from '@dorado/components'
import type { ActivityEntry } from '@dorado/contracts'

import { activityIcon, formatRelative } from '../_lib'

export type LeadActivityFeedProps = {
  entries: ActivityEntry[] | undefined
  days: number
  onViewMore?: () => void
  className?: string
}

export function LeadActivityFeed({ entries, days, onViewMore, className }: LeadActivityFeedProps) {
  return (
    <Card data-testid="lead-activity" className={className}>
      <div className="flex items-center justify-between gap-sm">
        <Text variant="small" className="text-muted-foreground">
          Activity
        </Text>
        <Text variant="micro" className="text-muted-foreground">
          {`Last ${days} days`}
        </Text>
      </div>
      {entries === undefined ? (
        <div role="status" aria-label="Loading activity" className="flex flex-col gap-sm">
          <Skeleton />
          <Skeleton />
        </div>
      ) : entries.length === 0 ? (
        <Text variant="small" className="text-muted-foreground">
          Nothing yet
        </Text>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {entries.map((entry) => {
            const Icon = activityIcon(entry)
            return (
              <li
                key={`${entry.at}-${entry.subject_id}-${entry.kind}`}
                data-kind={entry.kind}
                className="flex gap-sm py-sm"
              >
                <Icon aria-hidden className="mt-3xs size-4 shrink-0 text-muted-foreground" />
                <div className="flex min-w-0 flex-col gap-3xs">
                  <Text variant="small">{entry.summary}</Text>
                  <Text variant="micro" className="text-muted-foreground">
                    {`${entry.actor_name} · ${formatRelative(entry.at)}`}
                  </Text>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {onViewMore != null && entries !== undefined && (
        <Button variant="tertiary" size="sm" className="w-full" onClick={onViewMore}>
          View more
        </Button>
      )}
    </Card>
  )
}
