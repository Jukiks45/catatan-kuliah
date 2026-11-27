import { NextResponse } from "next/server";

export const maxDuration = 120;

/**
 * Summary + action items go to OpenRouter's free text model first, because it
 * is rarely rate-limited for text-only requests. Gemini Flash is kept as a
 * fallback so a busy provider never blocks the pipeline.
 */
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const SUMMARY_MODEL = "openrouter/free";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const GEMINI_SUMMARY_MODEL =
  process.env.GEMINI_SUMMARY_MODEL || "gemini-3.6-flash";

const MAX_TRANSCRIPT_CHARS = 150_000;

const SYSTEM_PROMPT =
  'Kamu adalah asisten pencatat kuliah akademik. Analisis transkrip perkuliahan berikut dan keluarkan output HANYA dalam format JSON valid dengan struktur: { "summary": "ringkasan materi kuliah dalam format markdown bullet points yang rapi", "action_items": ["daftar tugas, praktikum, kuis, atau deadline yang disebutkan dosen"] }. Jika tidak ada tugas yang disebutkan, kembalikan array kosong pada action_items. Jangan membungkus JSON dengan code fence.';

interface SummarizeBody {
  transcript?: unknown;
}

function jsonError(message: string, status = 500, extra?: object) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

function parseSummaryJson(raw: string): {
  summary: string;
  action_items: string[];
  fallback: boolean;
} {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  const candidates = [cleaned];
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(cleaned.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as {
        summary?: unknown;
        action_items?: unknown;
        actionItems?: unknown;
      };
      const summary =
        typeof parsed.summary === "string"
          ? parsed.summary.trim()
          : typeof parsed.summary === "object" && parsed.summary !== null
            ? JSON.stringify(parsed.summary)
            : "";
      const rawItems = parsed.action_items ?? parsed.actionItems;
      const actionItems = Array.isArray(rawItems)
        ? rawItems
            .map((item) => {
              if (typeof item === "string") return item.trim();
              if (item && typeof item === "object") {
                const record = item as Record<string, unknown>;
                const text =
                  record.text ?? record.task ?? record.title ?? record.item;
                return typeof text === "string" ? text.trim() : "";
              }
              return "";
            })
            .filter(Boolean)
        : [];

      if (summary) {
        return { summary, action_items: actionItems, fallback: false };
      }
    } catch {
      // try the next candidate
    }
  }

  return {
    summary: cleaned,
    action_items: [],
    fallback: true,
  };
}

type SummaryAttempt =
  | {
      status: "ok";
      text: string;
      model: string;
      provider: "openrouter" | "gemini";
      usage: unknown;
    }
  | {
      status: "failed";
      message: string;
      httpStatus: number;
      retryable: boolean;
    };

async function callOpenRouter(
  apiKey: string,
  body: Record<string, unknown>,
  siteUrl: string,
  siteName: string,
) {
  return fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": siteUrl,
      "X-Title": siteName,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(110_000),
  });
}

async function summarizeWithOpenRouter(
  apiKey: string,
  transcript: string,
): Promise<SummaryAttempt> {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  const siteName = process.env.NEXT_PUBLIC_SITE_NAME || "KuliahNotes AI";

  const baseBody: Record<string, unknown> = {
    model: SUMMARY_MODEL,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: `Transkrip perkuliahan:\n\n${transcript}`,
      },
    ],
    response_format: { type: "json_object" },
    temperature: 0.3,
    max_tokens: 4096,
  };

  let upstream: Response;
  try {
    upstream = await callOpenRouter(apiKey, baseBody, siteUrl, siteName);
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      status: "failed",
      message: timedOut
        ? "OpenRouter tidak merespons dalam batas waktu."
        : "Tidak dapat menghubungi OpenRouter.",
      httpStatus: 504,
      retryable: true,
    };
  }

  // Some free router backends reject response_format. Retry once without it.
  if (upstream.status === 400) {
    const raw = await upstream.text().catch(() => "");
    if (/response_format|json|structured/i.test(raw)) {
      const withoutFormat = { ...baseBody };
      delete withoutFormat.response_format;
      try {
        upstream = await callOpenRouter(
          apiKey,
          withoutFormat,
          siteUrl,
          siteName,
        );
      } catch {
        return {
          status: "failed",
          message: "Gagal menghubungi OpenRouter saat mencoba ulang.",
          httpStatus: 504,
          retryable: true,
        };
      }
    } else {
      return {
        status: "failed",
        message: `OpenRouter menolak permintaan. ${raw.slice(0, 300)}`,
        httpStatus: 502,
        retryable: false,
      };
    }
  }

  if (!upstream.ok) {
    const raw = await upstream.text().catch(() => "");
    let message = raw;
    try {
      const parsed = JSON.parse(raw) as {
        error?: { message?: string } | string;
        message?: string;
      };
      message =
        (typeof parsed.error === "object" && parsed.error?.message) ||
        (typeof parsed.error === "string" ? parsed.error : "") ||
        parsed.message ||
        raw;
    } catch {
      // keep raw
    }

    if (upstream.status === 401 || upstream.status === 403) {
      return {
        status: "failed",
        message: "OPENROUTER_API_KEY ditolak oleh OpenRouter.",
        httpStatus: 502,
        retryable: false,
      };
    }

    return {
      status: "failed",
      message: `OpenRouter gagal (${upstream.status}). ${message.slice(0, 300)}`,
      httpStatus: upstream.status === 429 ? 429 : 502,
      retryable: upstream.status === 429 || upstream.status >= 500,
    };
  }

  const data = (await upstream.json().catch(() => null)) as {
    choices?: Array<{ message?: { content?: unknown } }>;
    error?: { message?: string };
    model?: string;
    usage?: unknown;
  } | null;

  if (!data || data.error) {
    return {
      status: "failed",
      message: data?.error?.message || "Respons OpenRouter tidak valid.",
      httpStatus: 502,
      retryable: true,
    };
  }

  const content = data.choices?.[0]?.message?.content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .map((part) =>
              part && typeof part === "object" && "text" in part
                ? String((part as { text?: unknown }).text ?? "")
                : "",
            )
            .join("\n")
        : "";

  if (!text.trim()) {
    return {
      status: "failed",
      message: "Model tidak menghasilkan ringkasan.",
      httpStatus: 502,
      retryable: true,
    };
  }

  return {
    status: "ok",
    text,
    model: data.model ?? SUMMARY_MODEL,
    provider: "openrouter",
    usage: data.usage ?? null,
  };
}

async function summarizeWithGemini(
  apiKey: string,
  transcript: string,
): Promise<SummaryAttempt> {
  let upstream: Response;
  try {
    upstream = await fetch(
      `${GEMINI_URL}/${GEMINI_SUMMARY_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [
            {
              role: "user",
              parts: [{ text: `Transkrip perkuliahan:\n\n${transcript}` }],
            },
          ],
          generationConfig: {
            temperature: 0.3,
            maxOutputTokens: 8192,
            responseMimeType: "application/json",
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
        signal: AbortSignal.timeout(110_000),
      },
    );
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      status: "failed",
      message: timedOut
        ? "Gemini tidak merespons dalam batas waktu."
        : "Tidak dapat menghubungi Gemini.",
      httpStatus: 504,
      retryable: true,
    };
  }

  const data = (await upstream.json().catch(() => null)) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: unknown }> };
    }>;
    promptFeedback?: { blockReason?: string };
    usageMetadata?: unknown;
    error?: { message?: string };
  } | null;

  if (!upstream.ok) {
    return {
      status: "failed",
      message: `Gemini gagal (${upstream.status}). ${
        (data?.error?.message || "").slice(0, 300)
      }`,
      httpStatus: upstream.status === 429 ? 429 : 502,
      retryable: upstream.status === 429 || upstream.status >= 500,
    };
  }

  const text = (data?.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim();

  if (!text) {
    return {
      status: "failed",
      message: data?.promptFeedback?.blockReason
        ? `Transkrip ditolak filter keamanan Gemini (${data.promptFeedback.blockReason}).`
        : "Gemini tidak menghasilkan ringkasan.",
      httpStatus: 502,
      retryable: true,
    };
  }

  return {
    status: "ok",
    text,
    model: GEMINI_SUMMARY_MODEL,
    provider: "gemini",
    usage: data?.usageMetadata ?? null,
  };
}

export async function POST(request: Request) {
  const openrouterKey = process.env.OPENROUTER_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  if (!openrouterKey && !geminiKey) {
    return jsonError(
      "Belum ada penyedia ringkasan. Tambahkan OPENROUTER_API_KEY atau GEMINI_API_KEY ke .env.local lalu restart server.",
      500,
    );
  }

  let body: SummarizeBody;
  try {
    body = (await request.json()) as SummarizeBody;
  } catch {
    return jsonError("Body request harus JSON dengan field 'transcript'.", 400);
  }

  const rawTranscript =
    typeof body.transcript === "string" ? body.transcript.trim() : "";
  if (!rawTranscript) {
    return jsonError("Transkrip kosong. Tidak ada yang bisa diringkas.", 400);
  }

  const truncated = rawTranscript.length > MAX_TRANSCRIPT_CHARS;
  const transcript = truncated
    ? `${rawTranscript.slice(0, MAX_TRANSCRIPT_CHARS)}\n\n[Transkrip dipotong karena melebihi batas panjang.]`
    : rawTranscript;

  const failures: string[] = [];
  let retryable = true;
  let httpStatus = 502;

  if (openrouterKey) {
    const attempt = await summarizeWithOpenRouter(openrouterKey, transcript);
    if (attempt.status === "ok") {
      const parsed = parseSummaryJson(attempt.text);
      return NextResponse.json({
        summary: parsed.summary,
        action_items: parsed.action_items,
        fallback: parsed.fallback,
        truncated,
        model: attempt.model,
        provider: attempt.provider,
        usage: attempt.usage,
      });
    }
    failures.push(attempt.message);
    retryable = attempt.retryable;
    httpStatus = attempt.httpStatus;
  }

  if (geminiKey) {
    const attempt = await summarizeWithGemini(geminiKey, transcript);
    if (attempt.status === "ok") {
      const parsed = parseSummaryJson(attempt.text);
      return NextResponse.json({
        summary: parsed.summary,
        action_items: parsed.action_items,
        fallback: parsed.fallback,
        truncated,
        model: attempt.model,
        provider: attempt.provider,
        usage: attempt.usage,
      });
    }
    failures.push(attempt.message);
    retryable = attempt.retryable;
    httpStatus = attempt.httpStatus;
  }

  return jsonError(
    `Ringkasan gagal dibuat. ${failures.join(" | ") || "Tidak ada penyedia yang tersedia."}`,
    retryable ? httpStatus : 502,
    { retryable, detail: failures.join(" | ").slice(0, 300) },
  );
}
