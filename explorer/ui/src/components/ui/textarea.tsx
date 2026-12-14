import { Textarea as TextareaPrimitive } from '@ui-sdk/react/textarea'
import type * as React from 'react'
import { useCallback, useLayoutEffect, useRef } from 'react'

import { cn } from '@/lib/utils'

/* Why the value never reaches React: for a controlled <textarea>, React also rewrites its
   default text (the text inside the tag) on every keystroke. That is a change to the page,
   and with the app's many `:has()` rules Chrome then restyles most of the page each time:
   about 120ms a key in production, so fast typing lagged. So React sees a textarea with no
   value, and this component writes `value` (or the first `defaultValue`) onto the element
   itself, only when it differs: no change to the page, and the caret stays put. Callers
   still use `value` + `onChange`, or `defaultValue`, as with any textarea. */

function Textarea({
  className,
  value,
  defaultValue,
  ref,
  ...props
}: Omit<React.ComponentProps<'textarea'>, 'onSubmit'>) {
  const element = useRef<HTMLTextAreaElement | null>(null)
  const initial = useRef(defaultValue)

  const setRef = useCallback(
    (el: HTMLTextAreaElement | null) => {
      element.current = el
      if (typeof ref === 'function') ref(el)
      else if (ref) ref.current = el
    },
    [ref],
  )

  // The first value, once, before paint: `value` if it is controlled, else `defaultValue`
  // (later values are the next effect's job).
  useLayoutEffect(() => {
    const el = element.current
    if (!el) return
    const first = value ?? initial.current
    if (first != null) el.value = String(first)
  }, [])

  // Controlled: after every render, the element shows `value` (as React would, so a change
  // the screen refuses is put back), written only when it differs.
  useLayoutEffect(() => {
    const el = element.current
    if (!el || value == null) return
    const next = String(value)
    if (el.value !== next) el.value = next
  })

  return (
    <TextareaPrimitive
      ref={setRef}
      className={cn(
        'flex field-sizing-content min-h-16 w-full resize-none rounded-none border border-transparent border-b-input bg-transparent px-0 py-3 text-base transition-[color,border-color] outline-none placeholder:text-muted-foreground focus-visible:border-b-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        className,
      )}
      {...props}
    />
  )
}

export { Textarea }
