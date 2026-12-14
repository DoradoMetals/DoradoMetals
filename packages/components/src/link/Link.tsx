'use client'

import * as React from 'react'
import { Slot, Slottable } from '@radix-ui/react-slot'
import { ExternalLink } from '@dorado/icons'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../cn'

const linkVariants = cva(
  'cursor-pointer font-semibold decoration-1 underline-offset-4 hover:underline focus-visible:underline focus-ring aria-disabled:cursor-not-allowed aria-disabled:no-underline aria-disabled:opacity-50',
  {
    variants: {
      intent: {
        neutral: 'text-foreground',
        muted: 'text-muted-foreground hover:text-foreground aria-disabled:text-muted-foreground',
        foreground: 'text-foreground',
        success: 'text-success',
        danger: 'text-destructive',
        warning: 'text-warning',
        info: 'text-info',
        subtle: 'text-subtle',
      },
      variant: {
        inline: 'text-small',
        nav: 'nav-link transition-colors',
      },
    },
    defaultVariants: { intent: 'neutral', variant: 'inline' },
  }
)

export interface LinkProps
  extends React.AnchorHTMLAttributes<HTMLAnchorElement>, VariantProps<typeof linkVariants> {
  asChild?: boolean
  external?: boolean
  active?: boolean
}

// An anchor has no `disabled` attribute, so a disabled link stops its own click and middle click.
const stopClick = (event: React.MouseEvent) => {
  event.preventDefault()
  event.stopPropagation()
}

const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(
  (
    {
      className,
      intent,
      variant,
      active,
      asChild = false,
      external = false,
      children,
      onClick,
      onAuxClick,
      tabIndex,
      ...props
    },
    ref
  ) => {
    const disabled = props['aria-disabled'] === true || props['aria-disabled'] === 'true'
    const resolvedIntent = variant === 'nav' ? (active ? 'neutral' : 'muted') : intent
    const Comp = asChild ? Slot : 'a'
    return (
      <Comp
        className={cn(
          external && 'inline-flex items-center gap-2xs',
          linkVariants({ intent: resolvedIntent, variant, className })
        )}
        ref={ref}
        aria-current={active ? 'page' : undefined}
        {...props}
        tabIndex={disabled ? -1 : tabIndex}
        draggable={disabled ? false : props.draggable}
        onClick={disabled ? stopClick : onClick}
        onAuxClick={disabled ? stopClick : onAuxClick}
      >
        {external && <ExternalLink aria-hidden className="size-3 shrink-0" />}
        <Slottable>{children}</Slottable>
      </Comp>
    )
  }
)
Link.displayName = 'Link'

export { Link, linkVariants }
