'use client'

import * as React from 'react'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import { cn } from '../cn'
import { FieldLabel } from '../field/Field'

export type SwitchProps = React.ComponentProps<typeof SwitchPrimitive.Root> & {
  label?: React.ReactNode
}

export function Switch({ className, label, id, ...props }: SwitchProps) {
  const autoId = React.useId()
  const switchId = id ?? autoId
  const control = (
    <SwitchPrimitive.Root
      id={switchId}
      className={cn(
        'group peer relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors',
        'data-[state=unchecked]:bg-muted data-[state=unchecked]:border-border',
        'enabled:data-[state=unchecked]:hover:bg-accent enabled:data-[state=unchecked]:hover:border-border-strong',
        'data-[state=checked]:bg-primary enabled:data-[state=checked]:hover:opacity-85',
        'disabled:data-[state=checked]:bg-border-strong',
        'hit-area focus-ring',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          'pointer-events-none block size-4 rounded-full transition-transform motion-reduce:transition-none',
          'data-[state=unchecked]:translate-x-0.5 data-[state=unchecked]:bg-muted-foreground',
          'group-enabled:data-[state=unchecked]:group-hover:bg-subtle',
          'data-[state=checked]:translate-x-[18px] data-[state=checked]:bg-primary-foreground',
          'group-disabled:data-[state=checked]:bg-background',
          'group-disabled:data-[state=unchecked]:bg-border-strong'
        )}
      />
    </SwitchPrimitive.Root>
  )
  if (label == null) return control
  return (
    <div className="flex w-full items-center justify-between gap-sm">
      <FieldLabel htmlFor={switchId}>{label}</FieldLabel>
      {control}
    </div>
  )
}
