import { Clock } from "lucide-react";
import { PageHeader } from "@/components/opsx/page";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Area } from "@/nav";

/** An area that isn't built yet: its question and plan, clearly labelled. Never sample data. */
export function PlannedAreaPage({ area }: { area: Area }) {
  return (
    <>
      <PageHeader
        title={area.title}
        question={area.question}
        actions={<Badge variant="outline">Planned · Phase {area.phase}</Badge>}
      />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="size-4 text-muted-foreground" aria-hidden /> Not built yet
          </CardTitle>
          <CardDescription>
            This area arrives in Phase {area.phase}. Until then OpsX shows nothing here rather than sample or estimated
            data.
          </CardDescription>
        </CardHeader>
        {area.plan && (
          <CardContent>
            <p className="mb-2 text-sm font-medium">What it will do</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {area.plan.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </CardContent>
        )}
      </Card>
    </>
  );
}
