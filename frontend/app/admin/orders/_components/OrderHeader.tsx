'use client'

import type { Action } from '@dorado/contracts'
import { useMediaUp } from '@dorado/components'

import { useGetSession } from '@/shared/hooks/auth/queries'
import { isOwner } from '@/shared/utils/roles'

import { useAssignees, useAssignOrder, useOrderHeader } from '../_api'
import { OrderHeaderView } from './OrderHeaderView'
import type { OrderHeaderState } from './OrderState'

export type OrderHeaderProps = {
  orderId: string
  state?: OrderHeaderState
  place?: string
  onAction?: (action: Action) => void
  pending?: string | null
}

export function OrderHeader({ orderId, state, place, onAction, pending }: OrderHeaderProps) {
  const mobile = !useMediaUp('lg')
  const view = useOrderHeader(orderId).data
  // Assigning and reassigning is the owner's (ruling 155): the API refuses an
  // employee's PATCH of the assignee, so the header offers them no select and
  // names the assignee as text. Both read the staff list for the name.
  const owner = isOwner(useGetSession().user?.role)
  const employees = useAssignees().data ?? []
  const assign = useAssignOrder(orderId)

  if (!view) return null

  return (
    <OrderHeaderView
      layout={mobile ? 'mobile' : 'desktop'}
      direction={view.order.direction}
      state={state ?? view.state}
      name={view.user?.name}
      reference={view.reference}
      place={place}
      ordersToDate={view.user?.orders_to_date}
      assignees={employees
        .filter((employee) => employee.enabled)
        .map((employee) => ({ value: employee.user_id, label: employee.name }))}
      assignedToId={view.order.assigned_to_id ?? null}
      onAssign={
        owner
          ? (assigned_to_id) =>
              assign.mutate({
                assigned_to_id,
                expected_updated_at: view.order.updated_at ?? undefined,
              })
          : undefined
      }
      actions={view.actions ?? []}
      onAction={onAction}
      pending={pending}
    />
  )
}
