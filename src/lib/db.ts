import { normalizeActionItems } from "./constants";
import { assertSupabaseConfigured, supabase } from "./supabase";
import { deleteRecordingFile } from "./storage";
import type { ActionItem, AudioSource, Meeting } from "./types";

interface DbError {
  message: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

export interface CreateMeetingInput {
  title: string;
  course_name: string;
  duration_seconds: number;
  audio_url: string;
  storage_path: string;
  status?: Meeting["status"];
  summary?: string;
  transcript?: string;
  action_items?: ActionItem[];
  audio_source?: AudioSource;
  recorded_at?: string;
}

export type MeetingPatch = Partial<
  Pick<
    Meeting,
    | "title"
    | "course_name"
    | "status"
    | "summary"
    | "action_items"
    | "user_notes"
    | "transcript"
    | "audio_url"
    | "storage_path"
    | "duration_seconds"
    | "audio_source"
  >
>;

function dbErrorMessage(error: DbError): string {
  const message = error.message ?? "Terjadi kesalahan pada Supabase.";
  if (
    error.code === "42P01" ||
    /relation .*meetings.* does not exist/i.test(message)
  ) {
    return "Tabel 'meetings' belum ada. Jalankan supabase/schema.sql di SQL Editor Supabase.";
  }
  if (
    error.code === "42501" ||
    /row-level security|permission denied/i.test(message)
  ) {
    return "Akses tabel ditolak oleh RLS. Pastikan policy untuk tabel 'meetings' sudah dibuat.";
  }
  if (error.code === "PGRST116") {
    return "Rekaman tidak ditemukan.";
  }
  return message;
}

function isMissingAudioSource(error: DbError): boolean {
  return (
    error.code === "PGRST204" ||
    /audio_source/i.test(error.message ?? "") ||
    /could not find the 'audio_source' column/i.test(error.message ?? "")
  );
}

function normalizeMeeting(row: Record<string, unknown>): Meeting {
  return {
    ...(row as unknown as Meeting),
    action_items: normalizeActionItems(row.action_items),
  };
}

export async function listMeetings(): Promise<Meeting[]> {
  assertSupabaseConfigured();
  const { data, error } = await supabase
    .from("meetings")
    .select("*")
    .order("recorded_at", { ascending: false });

  if (error) throw new Error(dbErrorMessage(error));
  return (data ?? []).map(normalizeMeeting);
}

export async function getMeeting(id: string): Promise<Meeting | null> {
  assertSupabaseConfigured();
  const { data, error } = await supabase
    .from("meetings")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(dbErrorMessage(error));
  return data ? normalizeMeeting(data) : null;
}

export async function createMeeting(
  input: CreateMeetingInput,
): Promise<Meeting> {
  assertSupabaseConfigured();

  const payload: Record<string, unknown> = {
    title: input.title,
    course_name: input.course_name,
    duration_seconds: Math.round(input.duration_seconds),
    audio_url: input.audio_url,
    storage_path: input.storage_path,
    status: input.status ?? "transcribing",
    summary: input.summary ?? "",
    transcript: input.transcript ?? "",
    action_items: input.action_items ?? [],
  };

  if (input.audio_source) payload.audio_source = input.audio_source;
  if (input.recorded_at) payload.recorded_at = input.recorded_at;

  let result = await supabase
    .from("meetings")
    .insert(payload)
    .select("*")
    .single();

  // The minimum PRD schema does not include audio_source. Retry without it
  // so the app still works on that schema.
  if (result.error && isMissingAudioSource(result.error)) {
    delete payload.audio_source;
    result = await supabase
      .from("meetings")
      .insert(payload)
      .select("*")
      .single();
  }

  if (result.error) throw new Error(dbErrorMessage(result.error));
  return normalizeMeeting(result.data);
}

export async function updateMeeting(
  id: string,
  patch: MeetingPatch,
): Promise<Meeting> {
  assertSupabaseConfigured();

  const payload: Record<string, unknown> = { ...patch };
  let result = await supabase
    .from("meetings")
    .update(payload)
    .eq("id", id)
    .select("*")
    .single();

  if (
    result.error &&
    "audio_source" in payload &&
    isMissingAudioSource(result.error)
  ) {
    delete payload.audio_source;
    result = await supabase
      .from("meetings")
      .update(payload)
      .eq("id", id)
      .select("*")
      .single();
  }

  if (result.error) throw new Error(dbErrorMessage(result.error));
  return normalizeMeeting(result.data);
}

export async function deleteMeetingFully(meeting: Meeting): Promise<void> {
  assertSupabaseConfigured();

  if (meeting.storage_path) {
    await deleteRecordingFile(meeting.storage_path);
  }

  const { error } = await supabase.from("meetings").delete().eq("id", meeting.id);
  if (error) throw new Error(dbErrorMessage(error));
}
