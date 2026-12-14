import { CaretDownIcon, CheckIcon, XIcon } from '@phosphor-icons/react'
import {
  SelectContent as SelectContentPrimitive,
  SelectGroupLabel,
  SelectGroup as SelectGroupPrimitive,
  SelectItemIndicator,
  SelectItem as SelectItemPrimitive,
  SelectItemText,
  SelectList,
  Select as SelectPrimitive,
  type SelectProps as SelectPrimitiveProps,
  SelectSeparator as SelectSeparatorPrimitive,
  SelectTrigger as SelectTriggerPrimitive,
  SelectValue as SelectValuePrimitive,
} from '@ui-sdk/react/select'
import * as React from 'react'
import type { UiProps } from '@/lib/ui-props'
import { cn } from '@/lib/utils'

// Values that mean "nothing chosen" even though they are real option values, such as the
// "All" entry of a filter. There is nothing to clear when one of these is selected.
const EMPTY_VALUES = new Set(['', 'all', 'any', 'none'])

function hasSelection(value: unknown) {
  if (Array.isArray(value)) return value.length > 0
  if (value === null || value === undefined) return false
  return !EMPTY_VALUES.has(String(value).toLowerCase())
}

type SelectContextValue = { clear: (() => void) | null; placeholder?: string }

const SelectClearContext = React.createContext<SelectContextValue>({
  clear: null,
})

type SelectProps = Omit<
  SelectPrimitiveProps<unknown, boolean | undefined>,
  'value' | 'defaultValue' | 'onValueChange' | 'children'
> & {
  // biome-ignore lint/suspicious/noExplicitAny: values are whatever the items carry; each caller narrows its own
  value?: any
  // biome-ignore lint/suspicious/noExplicitAny: as above
  defaultValue?: any
  // biome-ignore lint/suspicious/noExplicitAny: as above
  onValueChange?: (value: any, details: never) => void
  children?: React.ReactNode
  /**
   * Shows a small clear button on the trigger once something is chosen, so a selection can
   * be undone. Turn it off where the field always needs a value (a status tab, a required
   * type) and clearing would leave it invalid.
   */
  clearable?: boolean
}

function Select({
  clearable = true,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  ...props
}: SelectProps) {
  // Always controlled underneath, so the clear button works without a value from the caller.
  const [innerValue, setInnerValue] = React.useState<unknown>(
    defaultValue ?? (props.multiple ? [] : null),
  )
  const isControlled = value !== undefined
  const current = isControlled ? value : innerValue

  const handleChange = React.useCallback(
    (next: unknown, details: never) => {
      if (!isControlled) setInnerValue(next)
      onValueChange?.(next, details)
    },
    [isControlled, onValueChange],
  )

  const clear =
    clearable && !props.disabled && !props.readOnly && hasSelection(current)
      ? () => handleChange(props.multiple ? [] : null, undefined as never)
      : null

  return (
    <SelectClearContext.Provider value={{ clear, placeholder }}>
      <SelectPrimitive
        {...props}
        placeholder={placeholder}
        value={current as never}
        onValueChange={handleChange as never}
      />
    </SelectClearContext.Provider>
  )
}

function SelectGroup({
  className,
  ...props
}: UiProps<typeof SelectGroupPrimitive>) {
  return (
    <SelectGroupPrimitive
      className={cn('scroll-my-1.5 p-0', className)}
      {...props}
    />
  )
}

function SelectValue({
  className,
  children,
  placeholder,
  ...props
}: Omit<UiProps<typeof SelectValuePrimitive>, 'children'> & {
  // biome-ignore lint/suspicious/noExplicitAny: called with the selected value, typed by the caller
  children?: React.ReactNode | ((value: any) => React.ReactNode)
}) {
  const context = React.useContext(SelectClearContext)
  const empty = placeholder ?? context.placeholder
  return (
    <SelectValuePrimitive
      className={cn('flex flex-1 text-left', className)}
      placeholder={empty}
      {...props}
    >
      {(state) => {
        if (state.placeholder) return empty
        if (typeof children === 'function') return children(state.value)
        if (children !== undefined) return children
        // An item that hasn't been rendered yet has no label: show the value itself.
        return state.label || String(state.value ?? '')
      }}
    </SelectValuePrimitive>
  )
}

function SelectTrigger({
  className,
  size = 'default',
  children,
  ...props
}: UiProps<typeof SelectTriggerPrimitive> & {
  size?: 'sm' | 'default'
}) {
  const { clear } = React.useContext(SelectClearContext)

  return (
    <SelectTriggerPrimitive
      data-size={size}
      className={cn(
        "flex w-full items-center justify-between gap-1.5 rounded-none border border-transparent border-b-input bg-transparent px-0 py-2 text-sm whitespace-nowrap transition-[color,border-color] outline-none focus-visible:border-b-ring disabled:cursor-not-allowed disabled:opacity-50 data-placeholder:text-muted-foreground data-[size=default]:h-10 data-[size=sm]:h-9 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      {...props}
    >
      {children}
      {clear && (
        // A span, not a button: the trigger is already a button and buttons can't nest.
        // Pointer and click events are stopped so clearing never opens the list.
        <span
          role="button"
          tabIndex={-1}
          aria-label="Clear selection"
          title="Clear selection"
          data-slot="select-clear"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            e.preventDefault()
            clear()
          }}
          className="flex shrink-0 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </span>
      )}
      <CaretDownIcon
        aria-hidden="true"
        className="pointer-events-none size-3.5 text-muted-foreground"
      />
    </SelectTriggerPrimitive>
  )
}

function SelectContent({
  className,
  children,
  side = 'bottom',
  sideOffset = 4,
  align = 'start',
  alignOffset = 0,
  alignItemWithTrigger = false,
  ...props
}: UiProps<typeof SelectContentPrimitive>) {
  return (
    <SelectContentPrimitive
      side={side}
      sideOffset={sideOffset}
      align={align}
      alignOffset={alignOffset}
      alignItemWithTrigger={alignItemWithTrigger}
      className={cn(
        'max-h-(--available-height) w-(--anchor-width) min-w-36 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-none bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 **:data-[slot$=-item]:data-highlighted:bg-foreground/10 **:data-[slot$=-separator]:bg-foreground/5',
        className,
      )}
      {...props}
    >
      <SelectList className="p-0">{children}</SelectList>
    </SelectContentPrimitive>
  )
}

function SelectLabel({
  className,
  ...props
}: UiProps<typeof SelectGroupLabel>) {
  return (
    <SelectGroupLabel
      className={cn(
        'px-3 py-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase',
        className,
      )}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}: UiProps<typeof SelectItemPrimitive>) {
  return (
    <SelectItemPrimitive
      className={cn(
        "relative flex w-full cursor-default items-center gap-2.5 rounded-none py-2 pr-8 pl-3 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-highlighted:bg-accent data-highlighted:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground not-data-[variant=destructive]:data-highlighted:**:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <SelectItemText className="flex flex-1 shrink-0 gap-2 whitespace-nowrap">
        {children}
      </SelectItemText>
      <SelectItemIndicator className="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
        <CheckIcon className="pointer-events-none" />
      </SelectItemIndicator>
    </SelectItemPrimitive>
  )
}

function SelectSeparator({
  className,
  ...props
}: UiProps<typeof SelectSeparatorPrimitive>) {
  return (
    <SelectSeparatorPrimitive
      className={cn(
        'pointer-events-none -mx-1.5 my-1.5 h-px bg-border/50',
        className,
      )}
      {...props}
    />
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
