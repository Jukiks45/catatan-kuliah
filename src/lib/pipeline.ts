"use client";

import { CHUNK_PAUSE_MS } from "./constants";
import { deleteRecordingFiles, uploadAudioChunk } from "./storage";
import { extractWebmHeader, withWebmHeader } from "./webm";

/** Vercel Functions reject request bodies above 4.5 MB. */
const INLINE_UPLOAD_LIMIT = 4 * 1024 * 1024;

export interface TranscribeResult {
  transcript: string;
  failedChunks: number[];
  model?: string;
}

export interface SummaryResult {
  summary: string;
  action_items: string[];
  fallback?: boolean;
  truncated?: boolean;
  model?: string;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function errorMessageFrom(payload: Record<string, unknown>, fallback: string) {
  return typeof payload.error === "string" && payload.error
    ? payload.error
    : fallback;
}

export async function requestTranscription(
  blob: Blob,
  partIndex: number,
  partTotal: number,
  onRetry?: (message: string) => void,
): Promise<string> {
  const maxAttempts = 3;

  // Large chunks bypass the Vercel body limit: upload straight to Supabase,
  // then let /api/transcribe fetch the public object and base64 it server-side.
  let temporaryPath: string | null = null;
  let storageUrl: string | null = null;
  if (blob.size > INLINE_UPLOAD_LIMIT) {
    try {
      const uploaded = await uploadAudioChunk(
        blob,
        `transkrip-${partIndex + 1}`,
        partIndex,
      );
      temporaryPath = uploaded.storagePath;
      storageUrl = uploaded.publicUrl;
    } catch (error) {
      onRetry?.(
        error instanceof Error
          ? `Upload sementara gagal (${error.message}). Mencoba kirim langsung...`
          : "Upload sementara gagal. Mencoba kirim langsung...",
      );
    }
  }

  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let response: Response;
      try {
        if (storageUrl) {
          response = await fetch("/api/transcribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ audioUrl: storageUrl, format: "webm" }),
          });
        } else {
          const formData = new FormData();
          formData.append(
            "file",
            new File([blob], `bagian-${partIndex + 1}-dari-${partTotal}.webm`, {
              type: blob.type || "audio/webm",
            }),
          );
          response = await fetch("/api/transcribe", {
            method: "POST",
            body: formData,
          });
        }
      } catch {
        if (attempt === maxAttempts) {
          throw new Error(
            "Koneksi ke server terputus saat mengirim potongan audio.",
          );
        }
        onRetry?.("Koneksi terputus. Mencoba ulang dalam 5 detik...");
        await sleep(5000);
        continue;
      }

      const payload = await readJson(response);

      if (response.ok && typeof payload.transcript === "string") {
        return payload.transcript;
      }

      const message = errorMessageFrom(
        payload,
        `Transkripsi bagian ${partIndex + 1} gagal (HTTP ${response.status}).`,
      );
      const retryable =
        Boolean(payload.retryable) ||
        response.status === 429 ||
        response.status >= 500;

      if (!retryable || attempt === maxAttempts) {
        throw new Error(message);
      }

      const wait = response.status === 429 ? 10_000 * attempt : 5_000 * attempt;
      onRetry?.(`${message} Menunggu ${Math.round(wait / 1000)} detik...`);
      await sleep(wait);
    }

    throw new Error("Transkripsi gagal setelah beberapa kali percobaan.");
  } finally {
    if (temporaryPath) {
      void deleteRecordingFiles([temporaryPath]).catch(() => undefined);
    }
  }
}

export async function transcribeChunks(
  chunks: Blob[],
  options?: {
    onStart?: (index: number, total: number) => void;
    onDone?: (index: number, total: number, text: string) => void;
    onWaiting?: (seconds: number, nextIndex: number, total: number) => void;
    onRetry?: (message: string) => void;
  },
): Promise<TranscribeResult> {
  if (!chunks.length) {
    throw new Error("Tidak ada potongan audio untuk ditranskrip.");
  }

  const transcripts: string[] = [];
  const failedChunks: number[] = [];
  const webmHeader = await extractWebmHeader(chunks[0]);

  for (let index = 0; index < chunks.length; index += 1) {
    options?.onStart?.(index, chunks.length);
    try {
      const preparedChunk =
        index === 0
          ? chunks[index]
          : await withWebmHeader(chunks[index], webmHeader);
      const text = await requestTranscription(
        preparedChunk,
        index,
        chunks.length,
        options?.onRetry,
      );
      const clean = text.trim();
      // An empty result means silence, not a failure: keep going so a quiet
      // stretch does not discard the rest of the lecture.
      if (clean) transcripts.push(`Bagian ${index + 1}\n${clean}`);
      options?.onDone?.(index, chunks.length, clean);
    } catch (error) {
      failedChunks.push(index);
      const message =
        error instanceof Error ? error.message : "Transkripsi gagal.";
      transcripts.push(`[Bagian ${index + 1} gagal ditranskripsi: ${message}]`);
    }

    if (index < chunks.length - 1) {
      const seconds = Math.round(CHUNK_PAUSE_MS / 1000);
      options?.onWaiting?.(seconds, index + 1, chunks.length);
      await sleep(CHUNK_PAUSE_MS);
    }
  }

  if (failedChunks.length === chunks.length) {
    throw new Error(
      "Semua potongan audio gagal ditranskrip. Periksa koneksi/kuota penyedia transkripsi lalu coba lagi.",
    );
  }

  if (!transcripts.length) {
    throw new Error(
      "Tidak ada ucapan yang terdeteksi pada rekaman ini. Pastikan mikrofon menangkap suara sebelum merekam.",
    );
  }

  return {
    transcript: transcripts.join("\n\n"),
    failedChunks,
  };
}

export async function requestSummary(
  transcript: string,
  onRetry?: (message: string) => void,
): Promise<SummaryResult> {
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response: Response;
    try {
      response = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript }),
      });
    } catch {
      if (attempt === maxAttempts) {
        throw new Error("Koneksi ke server terputus saat membuat ringkasan.");
      }
      onRetry?.("Koneksi terputus. Mencoba ulang dalam 5 detik...");
      await sleep(5000);
      continue;
    }

    const payload = await readJson(response);

    if (response.ok && typeof payload.summary === "string") {
      return {
        summary: payload.summary,
        action_items: Array.isArray(payload.action_items)
          ? payload.action_items.filter(
              (item): item is string => typeof item === "string",
            )
          : [],
        fallback: Boolean(payload.fallback),
        truncated: Boolean(payload.truncated),
        model:
          typeof payload.model === "string" ? payload.model : undefined,
      };
    }

    const message = errorMessageFrom(
      payload,
      `Penyusunan ringkasan gagal (HTTP ${response.status}).`,
    );
    const retryable =
      Boolean(payload.retryable) ||
      response.status === 429 ||
      response.status >= 500;

    if (!retryable || attempt === maxAttempts) {
      throw new Error(message);
    }

    const wait = response.status === 429 ? 10_000 : 6_000;
    onRetry?.(`${message} Menunggu ${Math.round(wait / 1000)} detik...`);
    await sleep(wait);
  }

  throw new Error("Ringkasan gagal dibuat.");
}
