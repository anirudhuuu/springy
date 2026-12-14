import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const TONES: Record<string, string> = {
  GET: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  POST: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  PUT: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  PATCH: "bg-violet-500/10 text-violet-700 dark:text-violet-400",
  DELETE: "bg-red-500/10 text-red-700 dark:text-red-400",
};

export function MethodBadge({ method, className }: { method: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn("w-[3.75rem] justify-center", TONES[method] ?? "bg-muted text-muted-foreground", className)}>
      {method}
    </Badge>
  );
}

export function StatusBadge({ status, className }: { status: number | null | undefined; className?: string }) {
  const tone =
    status == null ? "bg-muted text-muted-foreground"
    : status >= 500 ? "bg-red-500/10 text-red-700 dark:text-red-400"
    : status >= 400 ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
    : status >= 300 ? "bg-sky-500/10 text-sky-700 dark:text-sky-400"
    : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  return (
    <Badge variant="outline" className={cn("tabular-nums", tone, className)}>
      {status ?? "?"}
    </Badge>
  );
}
