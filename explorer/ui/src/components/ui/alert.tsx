import { cva, type VariantProps } from 'class-variance-authority'
import type * as React from 'react'

import { cn } from '@/lib/utils'

// A note on the page: flat and square, a line down its left edge in the colour of its kind.
const alertVariants = cva(
  "relative grid w-full gap-1 border-l-2 bg-muted/50 px-4 py-3 text-sm has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-3 [&>svg]:row-span-2 [&>svg]:mt-0.5 [&>svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'border-foreground/30 [&>svg]:text-muted-foreground',
        info: 'border-primary [&>svg]:text-primary',
        success: 'border-green-600 dark:border-green-400 [&>svg]:text-green-700 dark:[&>svg]:text-green-400',
        destructive: 'border-destructive bg-destructive/5 [&>svg]:text-destructive',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

function Alert({ className, variant, ...props }: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  // Something that went wrong is announced at once; the rest wait their turn.
  return <div data-slot="alert" role={variant === 'destructive' ? 'alert' : 'status'} className={cn(alertVariants({ variant }), className)} {...props} />
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="alert-title" className={cn('text-xs font-semibold tracking-wider uppercase', className)} {...props} />
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="alert-description" className={cn('leading-relaxed text-muted-foreground', className)} {...props} />
}

export { Alert, AlertDescription, AlertTitle, alertVariants }
