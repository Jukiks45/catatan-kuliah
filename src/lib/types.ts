export type MeetingStatus =
  | "recording"
  | "uploading"
  | "transcribing"
  | "summarizing"
  | "completed"
  | "failed";

export type AudioSource = "microphone" | "tab_mic";

export interface ActionItem {
  id: string;
  text: string;
  done: boolean;
}

export interface Meeting {
  id: string;
  title: string;
  course_name: string;
  recorded_at: string;
  duration_seconds: number;
  audio_url: string;
  storage_path: string;
  status: MeetingStatus;
  summary: string;
  action_items: ActionItem[] | string[] | null;
  user_notes: string;
  transcript: string;
  /** Optional: not part of the minimum schema in the PRD. */
  audio_source?: AudioSource | null;
}

export type RecordingSource = "mic" | "tab-mic";

export interface PipelineProgress {
  stage: "uploading" | "transcribing" | "summarizing" | "saving" | "done";
  percent: number;
  message: string;
  chunkIndex?: number;
  chunkTotal?: number;
}

export const STATUS_META: Record<
  MeetingStatus,
  { label: string; className: string; dot: string }
> = {
  recording: {
    label: "Recording",
    className: "bg-rec/10 text-rec border-rec/25",
    dot: "bg-rec",
  },
  uploading: {
    label: "Uploading",
    className: "bg-warn/10 text-warn border-warn/25",
    dot: "bg-warn",
  },
  transcribing: {
    label: "Transcribing",
    className: "bg-warn/10 text-warn border-warn/25",
    dot: "bg-warn",
  },
  summarizing: {
    label: "Summarizing",
    className: "bg-warn/10 text-warn border-warn/25",
    dot: "bg-warn",
  },
  completed: {
    label: "Completed",
    className: "bg-success/10 text-success border-success/25",
    dot: "bg-success",
  },
  failed: {
    label: "Failed",
    className: "bg-rec/10 text-rec border-rec/25",
    dot: "bg-rec",
  },
};
