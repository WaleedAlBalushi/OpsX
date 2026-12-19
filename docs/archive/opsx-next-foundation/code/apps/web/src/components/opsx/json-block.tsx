import { Copy, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** A JSON document the user copies or downloads (policies, templates, evidence). */
export function JsonBlock({ title, value, file }: { title: string; value: unknown; file: string }) {
  const text = JSON.stringify(value, null, 2);
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = file;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{title}</p>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void navigator.clipboard?.writeText(text).then(() => toast.success("Copied"))}
          >
            <Copy /> Copy
          </Button>
          <Button variant="ghost" size="sm" onClick={download}>
            <Download /> {file}
          </Button>
        </div>
      </div>
      <pre className="max-h-72 overflow-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs">{text}</pre>
    </div>
  );
}
