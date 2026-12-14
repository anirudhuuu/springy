import type * as React from 'react'

// ui-sdk parts accept class names and children as functions of their state; our
// wrappers merge classes with `cn` and pass plain children, so they take the plain forms.
export type UiProps<
  C extends
    // biome-ignore lint/suspicious/noExplicitAny: any component's props, as React's own ComponentProps allows
    React.JSXElementConstructor<any> | keyof React.JSX.IntrinsicElements,
> = Omit<React.ComponentProps<C>, 'className' | 'children'> & {
  className?: string
  children?: React.ReactNode
}
