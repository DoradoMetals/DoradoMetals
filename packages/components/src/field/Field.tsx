import * as React from 'react'
import { cva } from 'class-variance-authority'
import { cn } from '../cn'

export const fieldTrigger = cva(
  cn(
    'flex min-h-(--control-lg) w-full items-center gap-xs rounded-lg border bg-card px-sm text-field text-foreground transition-colors',
    'border-border focus-within:border-primary focus-visible:outline-none focus-visible:border-primary',
    'aria-[invalid=true]:border-destructive data-[invalid]:border-destructive',
    'disabled:cursor-not-allowed disabled:opacity-50 disabled:text-foreground-disabled',
    'data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[disabled]:text-foreground-disabled',
    'not-data-[disabled]:data-[readonly]:cursor-default'
  )
)

export const fieldPanel = cva(
  'z-50 flex flex-col gap-xs rounded-lg border border-border bg-popover p-xs'
)

export const fieldOption = cva(
  cn(
    'flex min-h-(--control-sm-plus) cursor-pointer items-center gap-xs rounded-sm px-sm text-field text-muted-foreground outline-none',
    'data-[highlighted]:bg-accent data-[highlighted]:text-foreground not-data-[disabled]:hover:bg-accent not-data-[disabled]:hover:text-foreground',
    'data-[state=checked]:text-foreground aria-[selected=true]:text-foreground',
    'data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50'
  )
)

export type FieldProps = {
  label: React.ReactNode
  htmlFor?: string
  message?: React.ReactNode
  invalid?: boolean
  children: React.ReactNode
  className?: string
}

export function Field({ label, htmlFor, message, invalid, children, className }: FieldProps) {
  const autoId = React.useId()
  const messageId = `${htmlFor ?? autoId}-message`
  return (
    <div className={cn('flex w-full flex-col gap-3xs', className)}>
      <FieldLabel htmlFor={htmlFor} className={cn(invalid && 'text-destructive')}>
        {label}
      </FieldLabel>
      {React.isValidElement<React.HTMLAttributes<HTMLElement>>(children)
        ? React.cloneElement(children, {
            'aria-describedby':
              [children.props['aria-describedby'], message != null ? messageId : null]
                .filter(Boolean)
                .join(' ') || undefined,
            'aria-invalid': invalid || children.props['aria-invalid'] || undefined,
          })
        : children}
      {message != null && (
        <p
          id={messageId}
          className={cn('text-micro', invalid ? 'text-destructive' : 'text-muted-foreground')}
        >
          {message}
        </p>
      )}
    </div>
  )
}

export const FieldLabel = React.forwardRef<
  HTMLLabelElement,
  React.LabelHTMLAttributes<HTMLLabelElement>
>(({ className, ...props }, ref) => (
  <label
    ref={ref}
    className={cn('text-small font-medium text-muted-foreground', className)}
    {...props}
  />
))
FieldLabel.displayName = 'FieldLabel'
