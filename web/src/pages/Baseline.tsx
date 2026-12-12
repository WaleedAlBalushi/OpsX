

// Customer › Baseline. Primary question: "What do we expect for this customer, and is it met?"
// Owner API: GET /api/customers/:id/baseline

export function ago(value: string | null): string {
  if (!value) return "—";
  const min = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 120) return `${min} min ago`;
  if (min < 2880) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

