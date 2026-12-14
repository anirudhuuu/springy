import type * as React from "react";
import { cn } from "@/lib/utils";

/** A plain <select> in the Masterji look, for short filter lists inside the legacy views. */
export function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-8 max-w-full rounded-none border border-input bg-card px-2 text-xs text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
