import {
  audioSourceLabel,
  formatDateTime,
  formatDuration,
  normalizeActionItems,
  slugify,
} from "./constants";
import type { Meeting } from "./types";

export function meetingToMarkdown(meeting: Meeting): string {
  const items = normalizeActionItems(meeting.action_items);
  const actionLines = items.length
    ? items.map((item) => `- [${item.done ? "x" : " "}] ${item.text}`).join("\n")
    : "_Tidak ada action items._";

  return `---
title: "${meeting.title.replace(/"/g, '\\"')}"
course: "${meeting.course_name.replace(/"/g, '\\"')}"
recorded_at: "${meeting.recorded_at}"
duration: "${formatDuration(meeting.duration_seconds)}"
audio_source: "${audioSourceLabel(meeting.audio_source)}"
---

# ${meeting.title}

- **Mata kuliah:** ${meeting.course_name || "Umum"}
- **Tanggal:** ${formatDateTime(meeting.recorded_at)}
- **Durasi:** ${formatDuration(meeting.duration_seconds)}
- **Sumber audio:** ${audioSourceLabel(meeting.audio_source)}
- **Audio:** ${meeting.audio_url}

## Ringkasan Materi

${meeting.summary?.trim() || "_Ringkasan belum tersedia._"}

## Action Items

${actionLines}

## Catatan Pribadi

${meeting.user_notes?.trim() || "_Belum ada catatan._"}

## Transkrip

${meeting.transcript?.trim() || "_Transkrip belum tersedia._"}
`;
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function markdownFilename(meeting: Meeting): string {
  return `${slugify(meeting.title || "catatan-kuliah")}.md`;
}
