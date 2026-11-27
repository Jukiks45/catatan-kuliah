import { NextResponse } from "next/server";

export const maxDuration = 300;

/**
 * Transcription runs entirely on Google Gemini. `gemini-3.5-transcribe` is a
 * dedicated ASR model that accepts audio inline and returns plain text.
 */
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const GEMINI_MODEL =
  process.env.GEMINI_TRANSCRIBE_MODEL || "gemini-3.5-transcribe";
/** Tried only when the ASR model is overloaded (503) or unavailable (404). */
const GEMINI_FALLBACK_MODELS = ["gemini-3.6-flash"];
/** Inline audio must keep the whole request under ~20 MB after Base64. */
const GEMINI_MAX_BYTES = 14 * 1024 * 1024;

const SYSTEM_PROMPT =
  "Dengarkan rekaman perkuliahan ini dengan saksama. Lakukan transkripsi kata demi kata secara akurat dalam bahasa aslinya (Indonesia/Inggris). Pertahankan istilah teknis akademik (seperti nama library, rumus, atau konsep). Jangan meringkas.";

const MAX_FILE_BYTES = 24 * 1024 * 1024;
/** Vercel serverless functions cap request bodies at 4.5 MB. */
const INLINE_LIMIT_BYTES = 4 * 1024 * 1024;

function jsonError(message: string, status = 500, extra?: object) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

function detectAudioFormat(filename: string, mimeType = ""): string {
  const value = `${filename} ${mimeType}`.toLowerCase();
  if (value.includes("wav")) return "wav";
  if (value.includes("mp3") || value.includes("mpeg")) return "mp3";
  if (value.includes("m4a") || value.includes("mp4")) return "m4a";
  if (value.includes("ogg") || value.includes("opus")) return "ogg";
  if (value.includes("flac")) return "flac";
  if (value.includes("aac")) return "aac";
  return "webm";
}

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  let audioBuffer: Buffer;
  let format = "webm";
  let source: "upload" | "storage_url" = "upload";

  if (contentType.includes("application/json")) {
    // Fallback used by the client for chunks > 4 MB. The audio was uploaded
    // directly from the browser to Supabase Storage, so the Vercel body limit
    // is bypassed entirely.
    let body: { audioUrl?: unknown; format?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonError("Body JSON tidak valid.", 400);
    }
    if (typeof body.audioUrl !== "string" || !body.audioUrl) {
      return jsonError("Field 'audioUrl' wajib diisi.", 400);
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!supabaseUrl) {
      return jsonError("NEXT_PUBLIC_SUPABASE_URL belum dikonfigurasi.", 500);
    }

    let audioUrl: URL;
    let allowedOrigin: string;
    try {
      audioUrl = new URL(body.audioUrl);
      allowedOrigin = new URL(supabaseUrl).origin;
    } catch {
      return jsonError("URL audio tidak valid.", 400);
    }

    if (
      audioUrl.origin !== allowedOrigin ||
      !audioUrl.pathname.startsWith("/storage/v1/object/public/recordings/")
    ) {
      return jsonError(
        "URL audio harus berasal dari bucket publik 'recordings' milik Supabase Anda.",
        400,
      );
    }

    let download: Response;
    try {
      download = await fetch(audioUrl.toString(), {
        cache: "no-store",
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      return jsonError("Gagal mengunduh potongan audio dari Supabase.", 502);
    }
    if (!download.ok) {
      return jsonError(
        `Gagal mengambil audio dari Supabase Storage (HTTP ${download.status}).`,
        502,
      );
    }
    const arrayBuffer = await download.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_FILE_BYTES) {
      return jsonError("Potongan audio terlalu besar.", 413);
    }
    audioBuffer = Buffer.from(arrayBuffer);
    format =
      typeof body.format === "string" && body.format
        ? body.format
        : detectAudioFormat(audioUrl.pathname);
    source = "storage_url";
  } else {
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > INLINE_LIMIT_BYTES * 1.3) {
      return jsonError(
        "Potongan audio melebihi batas body Vercel. Gunakan jalur upload Supabase (audioUrl).",
        413,
      );
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonError(
        "Body request tidak valid. Kirim audio sebagai FormData 'file' atau JSON 'audioUrl'.",
        400,
      );
    }

    const file = formData.get("file");
    if (
      !file ||
      typeof file === "string" ||
      typeof file.arrayBuffer !== "function"
    ) {
      return jsonError("File audio tidak ditemukan pada field 'file'.", 400);
    }
    if (file.size === 0) {
      return jsonError("File audio kosong.", 400);
    }
    if (file.size > MAX_FILE_BYTES) {
      return jsonError(
        `Ukuran potongan audio melebihi batas ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB.`,
        413,
      );
    }

    const filename =
      "name" in file ? String(file.name || "audio.webm") : "audio.webm";
    const mimeType =
      "type" in file ? String(file.type || "audio/webm") : "audio/webm";
    format = detectAudioFormat(filename, mimeType);
    audioBuffer = Buffer.from(await file.arrayBuffer());
  }

  if (!audioBuffer || audioBuffer.byteLength === 0) {
    return jsonError("Data audio kosong.", 400);
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return jsonError(
      "GEMINI_API_KEY belum diatur. Tambahkan ke .env.local lalu restart server.",
      500,
    );
  }

  return transcribeWithGemini(apiKey, audioBuffer, format, source);
}

function geminiMimeType(format: string): string {
  switch (format) {
    case "wav":
      return "audio/wav";
    case "mp3":
      return "audio/mp3";
    case "m4a":
      return "audio/mp4";
    case "ogg":
      return "audio/ogg";
    case "flac":
      return "audio/flac";
    case "aac":
      return "audio/aac";
    default:
      return "audio/webm";
  }
}

interface GeminiPart {
  text?: unknown;
}

type GeminiAttempt =
  | { status: "ok"; text: string; finishReason: string | null; usage: unknown }
  | { status: "busy"; message: string }
  | { status: "error"; response: NextResponse };

/**
 * Transcribes one audio chunk with Gemini, falling back to a multimodal Flash
 * model when the dedicated ASR model is temporarily unavailable.
 */
async function transcribeWithGemini(
  apiKey: string,
  audioBuffer: Buffer,
  format: string,
  source: "upload" | "storage_url",
) {
  if (audioBuffer.byteLength > GEMINI_MAX_BYTES) {
    return jsonError(
      `Potongan audio terlalu besar untuk Gemini (maks ${Math.round(GEMINI_MAX_BYTES / 1024 / 1024)} MB). Turunkan CHUNK_TIMESLICE_MS agar potongan lebih kecil.`,
      413,
    );
  }

  const mimeType = geminiMimeType(format);
  const base64 = audioBuffer.toString("base64");
  const models = [
    GEMINI_MODEL,
    ...GEMINI_FALLBACK_MODELS.filter((model) => model !== GEMINI_MODEL),
  ];

  let lastBusyMessage = "";

  for (const model of models) {
    const attempt = await requestGeminiTranscription(
      apiKey,
      model,
      base64,
      mimeType,
    );

    if (attempt.status === "ok") {
      return NextResponse.json({
        transcript: attempt.text,
        model,
        provider: "gemini",
        finish_reason: attempt.finishReason,
        usage: attempt.usage,
        source,
        format,
      });
    }

    if (attempt.status === "error") {
      return attempt.response;
    }

    lastBusyMessage = attempt.message;
  }

  return jsonError(
    "Gemini sedang sibuk dan belum bisa mentranskrip. Aplikasi akan mencoba lagi otomatis.",
    503,
    { retryable: true, detail: lastBusyMessage.slice(0, 300) },
  );
}

async function requestGeminiTranscription(
  apiKey: string,
  model: string,
  base64: string,
  mimeType: string,
): Promise<GeminiAttempt> {
  let upstream: Response;
  try {
    upstream = await fetch(
      `${GEMINI_URL}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `${SYSTEM_PROMPT} Keluarkan hanya teks transkrip, tanpa pembuka, penutup, atau komentar tambahan.`,
                },
                { inline_data: { mime_type: mimeType, data: base64 } },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 16_384,
          },
        }),
        signal: AbortSignal.timeout(240_000),
      },
    );
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      status: "error",
      response: jsonError(
        timedOut
          ? "Gemini tidak merespons dalam batas waktu. Coba lagi."
          : "Tidak dapat menghubungi Gemini. Periksa koneksi server.",
        504,
      ),
    };
  }

  const data = (await upstream.json().catch(() => null)) as {
    candidates?: Array<{
      content?: { parts?: GeminiPart[] };
      finishReason?: string;
    }>;
    promptFeedback?: { blockReason?: string };
    usageMetadata?: unknown;
    error?: { message?: string; status?: string };
  } | null;

  if (!upstream.ok) {
    const message = data?.error?.message || `HTTP ${upstream.status}`;

    if (upstream.status === 429) {
      return {
        status: "error",
        response: jsonError(
          "Kuota Gemini sedang tercapai. Menunggu sebelum mencoba lagi...",
          429,
          { retryable: true, detail: message.slice(0, 300) },
        ),
      };
    }
    if (
      upstream.status === 400 ||
      upstream.status === 401 ||
      upstream.status === 403
    ) {
      return {
        status: "error",
        response: jsonError(
          `GEMINI_API_KEY ditolak atau request tidak valid: ${message.slice(0, 300)}`,
          502,
          { detail: message.slice(0, 300) },
        ),
      };
    }
    if (upstream.status === 503 || upstream.status === 404) {
      return { status: "busy", message: `${model}: ${message}` };
    }
    return {
      status: "error",
      response: jsonError(
        `Gemini gagal mentranskrip (${upstream.status}). ${message.slice(0, 500)}`,
        502,
        { retryable: upstream.status >= 500, detail: message.slice(0, 300) },
      ),
    };
  }

  const candidate = data?.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("")
    .replace(/^```[a-z]*\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  if (!text) {
    const blocked = data?.promptFeedback?.blockReason;
    return {
      status: "error",
      response: jsonError(
        blocked
          ? `Audio ditolak filter keamanan Gemini (${blocked}).`
          : "Gemini tidak menghasilkan transkrip. Coba potongan audio lain atau ulangi proses.",
        502,
        { retryable: !blocked },
      ),
    };
  }

  return {
    status: "ok",
    text,
    finishReason: candidate?.finishReason ?? null,
    usage: data?.usageMetadata ?? null,
  };
}
