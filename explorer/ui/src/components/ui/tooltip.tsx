'use client'

import {
  TooltipArrow,
  TooltipContent as TooltipContentPrimitive,
  Tooltip as TooltipPrimitive,
  TooltipTrigger as TooltipTriggerPrimitive,
} from '@ui-sdk/react/tooltip'
import type * as React from 'react'
import type { UiProps } from '@/lib/ui-props'
import { cn } from '@/lib/utils'

// ui-sdk tooltips need no provider (the next tooltip opens at once while one was just
// open); this stays so existing trees keep working.
function TooltipProvider({ children }: { children?: React.ReactNode }) {
  return children
}

function Tooltip({
  delay = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive>) {
  return <TooltipPrimitive delay={delay} {...props} />
}

function TooltipTrigger(props: UiProps<typeof TooltipTriggerPrimitive>) {
  return <TooltipTriggerPrimitive {...props} />
}

function TooltipContent({
  className,
  side = 'top',
  sideOffset = 4,
  align = 'center',
  alignOffset = 0,
  children,
  ...props
}: UiProps<typeof TooltipContentPrimitive>) {
  return (
    <TooltipContentPrimitive
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      className={cn(
        'z-50 inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-1.5 overflow-visible rounded-none bg-foreground px-3 py-1.5 text-xs text-background has-data-[slot=kbd]:pr-1.5 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-none',
        className,
      )}
      {...props}
    >
      {children}
      <TooltipArrow className="absolute z-50 size-2.5 rotate-45 rounded-none bg-foreground in-data-[side=bottom]:-top-1 in-data-[side=bottom]:left-[calc(var(--arrow-offset)-5px)] in-data-[side=left]:top-[calc(var(--arrow-offset)-5px)] in-data-[side=left]:-right-1 in-data-[side=right]:top-[calc(var(--arrow-offset)-5px)] in-data-[side=right]:-left-1 in-data-[side=top]:-bottom-1 in-data-[side=top]:left-[calc(var(--arrow-offset)-5px)]" />
    </TooltipContentPrimitive>
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
