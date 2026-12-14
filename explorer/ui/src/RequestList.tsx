import type { TraceSummary } from "./api.ts";
import { N_PLUS_ONE_MIN } from "./analyze.ts";
import { Badge } from "@/components/ui/badge";
import { MethodBadge, StatusBadge } from "@/components/method-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const time = (nanos: number) =>
  new Date(nanos / 1e6).toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function RequestList(props: {
  traces: TraceSummary[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const requests = props.traces.filter((t) => t.kind === "SERVER" && t.method && !t.internal);
  return (
    <section data-tour="request-list" className="flex h-[45vh] shrink-0 flex-col border-b bg-card md:h-auto md:min-h-0 md:border-r md:border-b-0" aria-label="Requests">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-4">
        <h2 className="text-xs font-semibold tracking-widest uppercase">Requests</h2>
        <Badge variant="secondary">{requests.length}</Badge>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <Table className="text-xs">
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-9">Time</TableHead>
              <TableHead className="h-9">Request</TableHead>
              <TableHead className="h-9">Status</TableHead>
              <TableHead className="h-9 text-right" title="SQL statements in the request">SQL</TableHead>
              <TableHead className="h-9 text-right">Duration</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {requests.map((t) => {
              const failed = t.error || (t.status ?? 0) >= 500;
              return (
                <TableRow
                  key={t.traceId}
                  data-state={t.traceId === props.selected ? "selected" : undefined}
                  className={cn("cursor-pointer", t.traceId === props.selected && "bg-accent hover:bg-accent")}
                  onClick={() => props.onSelect(t.traceId)}
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && props.onSelect(t.traceId)}
                >
                  <TableCell className="py-2 text-muted-foreground tabular-nums">{time(t.startNanos)}</TableCell>
                  <TableCell className="py-2">
                    <div className="flex items-center gap-2">
                      <MethodBadge method={t.method ?? ""} />
                      <span className="font-mono">{t.route ?? t.name}</span>
                    </div>
                  </TableCell>
                  <TableCell className="py-2">
                    <StatusBadge status={t.status} className={failed ? "ring-1 ring-red-500/30" : undefined} />
                  </TableCell>
                  <TableCell className="py-2 text-right tabular-nums">
                    {t.sqlCount ? t.sqlCount : ""}
                    {(t.maxRepeatedSelect ?? 0) >= N_PLUS_ONE_MIN && (
                      <Badge className="ml-1.5 bg-amber-500 text-white" title={`The same SELECT ran ${t.maxRepeatedSelect} times`}>
                        N+1
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="py-2 text-right tabular-nums">{t.durationMillis.toFixed(1)} ms</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {requests.length === 0 && <p className="px-4 py-10 text-center text-muted-foreground">No requests yet.</p>}
      </div>
    </section>
  );
}
