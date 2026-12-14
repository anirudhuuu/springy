import { cva, type VariantProps } from 'class-variance-authority'
import type * as React from 'react'

import { cn } from '@/lib/utils'

/**
 * A small outlined fact about a thing ("10.5 hours", "Hindi"): quieter than a Badge, which is
 * filled and says a state. Square, in normal case, a thin stroke and never a fill.
 */
const chipVariants = cva('inline-flex items-center gap-1 rounded-none border px-2 py-0.5 text-[0.6875rem] leading-4 whitespace-nowrap', {
  variants: {
    tone: {
      default: 'border-border text-muted-foreground',
      success: 'border-green-600/30 text-green-700 dark:border-green-400/30 dark:text-green-400',
      danger: 'border-destructive/30 text-destructive',
      special: 'border-primary/40 text-link',
    },
  },
  defaultVariants: { tone: 'default' },
})

function Chip({ className, tone, ...props }: React.ComponentProps<'span'> & VariantProps<typeof chipVariants>) {
  return <span data-slot="chip" className={cn(chipVariants({ tone }), className)} {...props} />
}

export { Chip, chipVariants }
