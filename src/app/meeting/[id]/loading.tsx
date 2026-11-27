import { Loader2 } from "lucide-react";

export default function MeetingLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas">
      <div className="flex items-center gap-2 text-xs text-ink-muted">
        <Loader2 className="h-4 w-4 animate-spin" />
        Memuat catatan...
      </div>
    </div>
  );
}
