import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { STATUS_META, type MeetingStatus } from "@/lib/types";

export function StatusBadge({
  status,
  label,
  className = "",
}: {
  status: MeetingStatus;
  label?: string;
  className?: string;
}) {
  const meta = STATUS_META[status] ?? STATUS_META.failed;
  const processing =
    status === "transcribing" || status === "summarizing" || status === "uploading";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.className} ${className}`}
    >
      {processing ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : status === "completed" ? (
        <CheckCircle2 className="h-3 w-3" />
      ) : status === "failed" ? (
        <AlertCircle className="h-3 w-3" />
      ) : (
        <span
          className={`h-1.5 w-1.5 rounded-full ${meta.dot} ${
            status === "recording" ? "animate-pulse" : ""
          }`}
        />
      )}
      {label ?? meta.label}
    </span>
  );
}
