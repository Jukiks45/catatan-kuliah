import type { ActionItem, AudioSource, Meeting } from "./types";

export const AUDIO_BUCKET = "recordings";
/** 25 minutes — keep each recorded part small (~5–6 MB at 32 kbps). */
export const CHUNK_TIMESLICE_MS = 1_500_000;
export const AUDIO_BITS_PER_SECOND = 32_000;
export const CHUNK_PAUSE_MS = 4_500;

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

export function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}j ${String(minutes).padStart(2, "0")}m`;
  }
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function formatDate(
  value: string | null | undefined,
  options?: Intl.DateTimeFormatOptions,
): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...options,
  }).format(date);
}

export function formatDateTime(value: string | null | undefined): string {
  return formatDate(value, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  return `${(bytes / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function audioSourceLabel(source?: AudioSource | null): string {
  return source === "tab_mic" ? "Browser Tab + Mic" : "Microphone";
}

export function downloadUrl(url: string, filename?: string): string {
  if (!url) return url;
  const base = `${url}${url.includes("?") ? "&" : "?"}download=`;
  return filename ? `${base}${encodeURIComponent(filename)}` : base;
}

export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_-]+/g, "-")
      .slice(0, 60) || "recording"
  );
}

/** Convert whatever is stored in action_items JSONB into a safe checklist shape. */
export function normalizeActionItems(value: unknown): ActionItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item, index) => {
      if (typeof item === "string") {
        const text = cleanActionText(item);
        if (!text) return null;
        return { id: `item-${index}-${stableHash(text)}`, text, done: false };
      }
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        const text = cleanActionText(
          String(record.text ?? record.task ?? record.title ?? ""),
        );
        if (!text) return null;
        return {
          id:
            typeof record.id === "string" && record.id
              ? record.id
              : `item-${index}-${stableHash(text)}`,
          text,
          done: Boolean(record.done ?? record.checked ?? false),
        };
      }
      return null;
    })
    .filter((item): item is ActionItem => item !== null);
}

function cleanActionText(text: string): string {
  return text
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
    .replace(/\*\*/g, "")
    .trim();
}

function stableHash(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

export function meetingSearchText(meeting: Meeting): string {
  return [meeting.title, meeting.course_name, meeting.summary, meeting.user_notes]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}
