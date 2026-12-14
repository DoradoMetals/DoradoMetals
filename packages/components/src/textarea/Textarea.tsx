'use client'

import * as React from 'react'
import { FieldLabel } from '../field/Field'
import { cn } from '../cn'

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label?: React.ReactNode
  message?: React.ReactNode
  invalid?: boolean
  success?: boolean
  showCount?: boolean
  className?: string
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      label,
      message,
      invalid,
      success,
      showCount,
      className,
      id,
      disabled,
      maxLength,
      value,
      defaultValue,
      onChange,
      onPointerDown,
      'aria-describedby': describedBy,
      ...props
    },
    ref
  ) => {
    const autoId = React.useId()
    const areaId = id ?? autoId
    const messageId = `${areaId}-message`
    const countId = `${areaId}-count`
    const [count, setCount] = React.useState(String(value ?? defaultValue ?? '').length)
    React.useEffect(() => {
      if (value != null) setCount(String(value).length)
    }, [value])

    const over = maxLength != null && count > maxLength

    return (
      <div className={cn('flex h-full w-full flex-col gap-3xs', className)}>
        {label != null && (
          <FieldLabel
            htmlFor={areaId}
            className={cn(invalid && 'text-destructive', success && 'text-success')}
          >
            {label}
          </FieldLabel>
        )}
        <textarea
          ref={ref}
          id={areaId}
          disabled={disabled}
          maxLength={maxLength}
          value={value}
          defaultValue={defaultValue}
          onChange={(e) => {
            if (value == null) setCount(e.currentTarget.value.length)
            onChange?.(e)
          }}
          aria-invalid={invalid || undefined}
          aria-describedby={
            [message != null ? messageId : null, showCount ? countId : null, describedBy]
              .filter(Boolean)
              .join(' ') || undefined
          }
          className={cn(
            'min-h-24 w-full flex-1 resize-y rounded-lg border border-border bg-card px-sm py-xs text-field text-foreground outline-none transition-colors',
            'placeholder:text-placeholder focus-visible:border-primary',
            invalid && 'border-destructive',
            success && 'border-success',
            'disabled:cursor-not-allowed disabled:opacity-50 disabled:text-foreground-disabled'
          )}
          {...props}
          onPointerDown={disabled ? undefined : onPointerDown}
        />
        {message != null && (
          <p
            id={messageId}
            className={cn(
              'text-micro w-full',
              invalid ? 'text-destructive' : success ? 'text-success' : 'text-muted-foreground'
            )}
          >
            {message}
          </p>
        )}
        {showCount && (
          <span
            id={countId}
            className={cn(
              'text-micro w-full text-right',
              over ? 'text-destructive' : 'text-muted-foreground'
            )}
          >
            {count}
            {maxLength != null && ` / ${maxLength}`}
          </span>
        )}
      </div>
    )
  }
)
Textarea.displayName = 'Textarea'
