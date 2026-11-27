import { AUDIO_BUCKET, slugify } from "./constants";
import { assertSupabaseConfigured, supabase } from "./supabase";

export interface UploadedAudio {
  publicUrl: string;
  storagePath: string;
}

function storageErrorMessage(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("bucket not found")) {
    return "Bucket 'recordings' belum dibuat di Supabase Storage. Jalankan supabase/schema.sql terlebih dahulu.";
  }
  if (
    lower.includes("row-level security") ||
    lower.includes("permission") ||
    lower.includes("unauthorized")
  ) {
    return "Upload ditolak oleh Supabase (RLS). Pastikan policy INSERT untuk bucket 'recordings' sudah dibuat.";
  }
  if (lower.includes("payload") || lower.includes("too large")) {
    return "File audio terlalu besar untuk Supabase Storage.";
  }
  return message;
}

export async function uploadRecording(
  blob: Blob,
  title: string,
): Promise<UploadedAudio> {
  assertSupabaseConfigured();

  const now = new Date();
  const folder = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const filename = `${now.getTime()}-${slugify(title)}.webm`;
  const storagePath = `${folder}/${filename}`;

  const { error } = await supabase.storage
    .from(AUDIO_BUCKET)
    .upload(storagePath, blob, {
      contentType: "audio/webm",
      cacheControl: "3600",
      upsert: false,
    });

  if (error) {
    throw new Error(storageErrorMessage(error.message));
  }

  const { data } = supabase.storage.from(AUDIO_BUCKET).getPublicUrl(storagePath);

  return { publicUrl: data.publicUrl, storagePath };
}

export async function uploadAudioChunk(
  blob: Blob,
  meetingTitle: string,
  index: number,
): Promise<UploadedAudio> {
  assertSupabaseConfigured();

  const now = new Date();
  const folder = `chunks/${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const filename = `${now.getTime()}-${slugify(meetingTitle)}-part-${index + 1}.webm`;
  const storagePath = `${folder}/${filename}`;

  const { error } = await supabase.storage
    .from(AUDIO_BUCKET)
    .upload(storagePath, blob, {
      contentType: "audio/webm",
      cacheControl: "3600",
      upsert: false,
    });

  if (error) throw new Error(storageErrorMessage(error.message));

  const { data } = supabase.storage.from(AUDIO_BUCKET).getPublicUrl(storagePath);
  return { publicUrl: data.publicUrl, storagePath };
}

export async function deleteRecordingFile(storagePath: string): Promise<void> {
  assertSupabaseConfigured();
  if (!storagePath) return;

  const { error } = await supabase.storage
    .from(AUDIO_BUCKET)
    .remove([storagePath]);

  if (error) {
    throw new Error(storageErrorMessage(error.message));
  }
}

export async function deleteRecordingFiles(
  storagePaths: string[],
): Promise<void> {
  if (!storagePaths.length) return;
  assertSupabaseConfigured();
  const { error } = await supabase.storage
    .from(AUDIO_BUCKET)
    .remove(storagePaths);
  if (error) throw new Error(storageErrorMessage(error.message));
}
