"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronDown,
  Clock3,
  Cloud,
  Copy,
  FileDown,
  FileText,
  Link2,
  ListChecks,
  Loader2,
  Maximize2,
  Mic,
  MoreHorizontal,
  PenLine,
  Printer,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { AudioPlayer } from "@/components/AudioPlayer";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Markdown } from "@/components/Markdown";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import {
  audioSourceLabel,
  formatDateTime,
  formatDuration,
  normalizeActionItems,
  slugify,
} from "@/lib/constants";
import { deleteMeetingFully, getMeeting, updateMeeting } from "@/lib/db";
import {
  downloadTextFile,
  markdownFilename,
  meetingToMarkdown,
} from "@/lib/export";
import { requestSummary } from "@/lib/pipeline";
import { isSupabaseConfigured } from "@/lib/supabase";
import type { Meeting } from "@/lib/types";

type TabKey = "summary" | "notes" | "transcript";
type NotesStatus = "idle" | "saving" | "saved" | "error";
type MenuKey = "export" | "more" | null;

interface MeetingDetailProps {
  meetingId: string;
  embedded?: boolean;
  onClose?: () => void;
  onDeleted?: () => void;
  onUpdated?: () => void;
}

const TABS: Array<{
  key: TabKey;
  label: string;
  icon: typeof ListChecks;
}> = [
  { key: "summary", label: "Summary", icon: ListChecks },
  { key: "notes", label: "Notes", icon: FileText },
  { key: "transcript", label: "Transcript", icon: Mic },
];

function buildTranscriptBlocks(transcript: string, durationSeconds: number) {
  const blocks = transcript
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  const totalChars = blocks.reduce((sum, block) => sum + block.length, 0) || 1;
  let consumed = 0;

  return blocks.map((block) => {
    const estimated =
      durationSeconds > 0
        ? Math.round((consumed / totalChars) * durationSeconds)
        : 0;
    consumed += block.length;
    const [firstLine, ...rest] = block.split("\n");
    const isChunkLabel = /^Bagian\s+\d+$/i.test(firstLine.trim());
    return {
      time: estimated,
      label: isChunkLabel ? firstLine.trim() : null,
      text: isChunkLabel ? rest.join("\n") : block,
    };
  });
}

export function MeetingDetail({
  meetingId,
  embedded = false,
  onClose,
  onDeleted,
  onUpdated,
}: MeetingDetailProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [loadError, setLoadError] = useState<string | null>(
    isSupabaseConfigured
      ? null
      : "Supabase belum dikonfigurasi. Isi environment variables di .env.local.",
  );
  const [tab, setTab] = useState<TabKey>("summary");

  const [titleDraft, setTitleDraft] = useState("");
  const [courseDraft, setCourseDraft] = useState("");
  const [savingMeta, setSavingMeta] = useState(false);

  const [notesDraft, setNotesDraft] = useState("");
  const [notesDirty, setNotesDirty] = useState(false);
  const [notesStatus, setNotesStatus] = useState<NotesStatus>("idle");
  const notesDraftRef = useRef("");
  const notesSavedRef = useRef("");

  const [editingTranscript, setEditingTranscript] = useState(false);
  const [transcriptDraft, setTranscriptDraft] = useState("");
  const [savingTranscript, setSavingTranscript] = useState(false);

  const [savingItems, setSavingItems] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [menu, setMenu] = useState<MenuKey>(null);
  const [copied, setCopied] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const menuRef = useRef<HTMLDivElement | null>(null);

  const hydrate = useCallback((row: Meeting) => {
    setMeeting(row);
    setTitleDraft(row.title);
    setCourseDraft(row.course_name);
    setNotesDraft(row.user_notes ?? "");
    notesDraftRef.current = row.user_notes ?? "";
    notesSavedRef.current = row.user_notes ?? "";
    setNotesDirty(false);
    setNotesStatus("idle");
    setTranscriptDraft(row.transcript ?? "");
    setEditingTranscript(false);
  }, []);

  const loadMeeting = useCallback(
    async () => {
      if (!isSupabaseConfigured) return;
      try {
        const row = await getMeeting(meetingId);
        if (!row) {
          setMeeting(null);
        } else {
          hydrate(row);
        }
        setLoadError(null);
      } catch (error) {
        setLoadError(
          error instanceof Error ? error.message : "Gagal memuat catatan.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [hydrate, meetingId],
  );

  useEffect(() => {
    // Defer the initial fetch one tick so the loading skeleton paints first.
    const timer = window.setTimeout(() => {
      void loadMeeting();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadMeeting]);

  useEffect(() => {
    if (embedded) return;
    if (!meeting) return;
    const previous = document.title;
    document.title = `${meeting.title} · KuliahNotes AI`;
    return () => {
      document.title = previous;
    };
  }, [embedded, meeting]);

  useEffect(() => {
    if (!menu) return;
    const handler = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const saveNotes = useCallback(
    async (value: string) => {
      if (!meeting) return;
      if (value === notesSavedRef.current) {
        setNotesDirty(false);
        setNotesStatus("saved");
        return;
      }
      setNotesStatus("saving");
      try {
        const updated = await updateMeeting(meeting.id, { user_notes: value });
        setMeeting((current) =>
          current ? { ...current, user_notes: updated.user_notes } : current,
        );
        notesSavedRef.current = updated.user_notes ?? "";
        if (notesDraftRef.current === notesSavedRef.current) {
          setNotesDirty(false);
        }
        setNotesStatus("saved");
        onUpdated?.();
      } catch (error) {
        setNotesStatus("error");
        toast(
          error instanceof Error
            ? error.message
            : "Gagal menyimpan catatan pribadi.",
          "error",
        );
      }
    },
    [meeting, onUpdated, toast],
  );

  useEffect(() => {
    if (!notesDirty || !meeting) return;
    const timer = setTimeout(() => {
      void saveNotes(notesDraftRef.current);
    }, 900);
    return () => clearTimeout(timer);
  }, [notesDraft, notesDirty, meeting, saveNotes]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "s"
      ) {
        event.preventDefault();
        if (meeting) void saveNotes(notesDraftRef.current);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [meeting, saveNotes]);

  const saveMetadata = async () => {
    if (!meeting || savingMeta) return;
    const nextTitle = titleDraft.trim();
    const nextCourse = courseDraft.trim() || "Umum";
    if (!nextTitle) {
      setTitleDraft(meeting.title);
      toast("Judul tidak boleh kosong.", "warning");
      return;
    }
    if (
      nextTitle === meeting.title &&
      nextCourse === meeting.course_name
    ) {
      setTitleDraft(nextTitle);
      setCourseDraft(nextCourse);
      return;
    }
    setSavingMeta(true);
    try {
      const updated = await updateMeeting(meeting.id, {
        title: nextTitle,
        course_name: nextCourse,
      });
      setMeeting(updated);
      setTitleDraft(updated.title);
      setCourseDraft(updated.course_name);
      onUpdated?.();
    } catch (error) {
      toast(
        error instanceof Error ? error.message : "Gagal menyimpan perubahan.",
        "error",
      );
    } finally {
      setSavingMeta(false);
    }
  };

  const saveTranscript = async () => {
    if (!meeting || savingTranscript) return;
    setSavingTranscript(true);
    try {
      const updated = await updateMeeting(meeting.id, {
        transcript: transcriptDraft.trim(),
      });
      setMeeting(updated);
      setTranscriptDraft(updated.transcript ?? "");
      setEditingTranscript(false);
      onUpdated?.();
      toast("Transkrip berhasil disimpan.", "success");
      if (transcriptDraft.trim() && !meeting.summary?.trim()) {
        toast(
          "Sekarang klik Re-run Summary untuk membuat ringkasan dari transkrip ini.",
          "info",
        );
      }
    } catch (error) {
      toast(
        error instanceof Error ? error.message : "Gagal menyimpan transkrip.",
        "error",
      );
    } finally {
      setSavingTranscript(false);
    }
  };

  const toggleActionItem = async (itemId: string) => {
    if (!meeting || savingItems) return;
    const currentItems = normalizeActionItems(meeting.action_items);
    const nextItems = currentItems.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item,
    );
    setMeeting({ ...meeting, action_items: nextItems });
    setSavingItems(true);
    try {
      const updated = await updateMeeting(meeting.id, {
        action_items: nextItems,
      });
      setMeeting(updated);
      onUpdated?.();
    } catch (error) {
      setMeeting({ ...meeting, action_items: currentItems });
      toast(
        error instanceof Error
          ? error.message
          : "Gagal menyimpan status checklist.",
        "error",
      );
    } finally {
      setSavingItems(false);
    }
  };

  const copyTranscript = async () => {
    if (!meeting?.transcript) return;
    try {
      await navigator.clipboard.writeText(meeting.transcript);
      setCopied(true);
      toast("Transkrip disalin ke clipboard.", "success");
    } catch {
      toast("Clipboard tidak tersedia. Salin teks secara manual.", "error");
    }
  };

  const copyLink = async () => {
    if (!meeting) return;
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/meeting/${meeting.id}`,
      );
      toast("Link catatan disalin.", "success");
      setMenu(null);
    } catch {
      toast("Gagal menyalin link.", "error");
    }
  };

  const exportMarkdown = () => {
    if (!meeting) return;
    downloadTextFile(markdownFilename(meeting), meetingToMarkdown(meeting));
    setMenu(null);
    toast("File Markdown diunduh.", "success");
  };

  const exportPdf = () => {
    setMenu(null);
    setTimeout(() => window.print(), 80);
  };

  const rerunSummary = async () => {
    if (!meeting) return;
    if (!meeting.transcript.trim()) {
      toast(
        "Transkrip masih kosong, ringkasan belum bisa dibuat ulang.",
        "warning",
      );
      return;
    }
    setMenu(null);
    setRerunning(true);
    try {
      await updateMeeting(meeting.id, { status: "summarizing" });
      setMeeting((current) =>
        current ? { ...current, status: "summarizing" } : current,
      );
      const summary = await requestSummary(meeting.transcript, (message) =>
        toast(message, "warning"),
      );
      const existing = normalizeActionItems(meeting.action_items);
      const items = normalizeActionItems(summary.action_items).map((item) => {
        const match = existing.find(
          (old) => old.text.toLowerCase() === item.text.toLowerCase(),
        );
        return match ? { ...item, id: match.id, done: match.done } : item;
      });
      const updated = await updateMeeting(meeting.id, {
        summary: summary.summary,
        action_items: items,
        status: "completed",
      });
      setMeeting(updated);
      setTab("summary");
      onUpdated?.();
      toast(
        summary.fallback
          ? "Ringkasan tersimpan, tetapi output model tidak sepenuhnya JSON."
          : "Summary & Action Items berhasil diperbarui.",
        summary.fallback ? "warning" : "success",
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Gagal membuat ulang ringkasan.";
      await updateMeeting(meeting.id, { status: "failed" }).catch(
        () => undefined,
      );
      setMeeting((current) =>
        current ? { ...current, status: "failed" } : current,
      );
      toast(message, "error");
    } finally {
      setRerunning(false);
    }
  };

  const handleDelete = async () => {
    if (!meeting) return;
    setDeleting(true);
    try {
      await deleteMeetingFully(meeting);
      toast("Rekaman dan file audio berhasil dihapus.", "success");
      setDeleteOpen(false);
      if (onDeleted) {
        onDeleted();
      } else {
        router.push("/");
        router.refresh();
      }
    } catch (error) {
      toast(
        error instanceof Error ? error.message : "Gagal menghapus rekaman.",
        "error",
      );
    } finally {
      setDeleting(false);
    }
  };

  const actionItems = useMemo(
    () => normalizeActionItems(meeting?.action_items),
    [meeting?.action_items],
  );
  const transcriptBlocks = useMemo(
    () =>
      buildTranscriptBlocks(
        meeting?.transcript ?? "",
        meeting?.duration_seconds ?? 0,
      ),
    [meeting?.transcript, meeting?.duration_seconds],
  );
  const wordCount = notesDraft.trim()
    ? notesDraft.trim().split(/\s+/).length
    : 0;

  const topBar = (
    <div
      className={`no-print sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-line px-3 py-2 backdrop-blur sm:px-4 ${
        embedded ? "bg-panel/95" : "bg-canvas/95"
      }`}
    >
      <div className="flex min-w-0 items-center gap-1">
        {embedded ? (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
            title="Tutup panel"
          >
            <X className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Tutup</span>
          </button>
        ) : (
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Kuliah
          </Link>
        )}
        {meeting && (
          <span className="hidden max-w-[180px] truncate text-[11px] text-ink-muted sm:inline">
            / {meeting.title}
          </span>
        )}
      </div>

      <div ref={menuRef} className="relative flex items-center gap-1">
        {embedded && meeting && (
          <Link
            href={`/meeting/${meeting.id}`}
            className="rounded-md p-1.5 text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
            title="Buka halaman penuh"
            aria-label="Buka halaman penuh"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </Link>
        )}
        <button
          type="button"
          onClick={() => setMenu(menu === "export" ? null : "export")}
          disabled={!meeting}
          className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink disabled:opacity-40"
        >
          <FileDown className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Export</span>
          <ChevronDown className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => setMenu(menu === "more" ? null : "more")}
          disabled={!meeting}
          className="rounded-md border border-line p-1.5 text-ink-secondary transition-colors hover:bg-elevated hover:text-ink disabled:opacity-40"
          aria-label="Menu lainnya"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        {menu === "export" && (
          <div className="animate-fade-in absolute top-full right-0 z-40 mt-1 w-56 overflow-hidden rounded-lg border border-line bg-[#252525] p-1 shadow-2xl shadow-black/50">
            <button
              type="button"
              onClick={exportMarkdown}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
            >
              <FileDown className="h-3.5 w-3.5" />
              <span>
                Download Markdown
                <span className="block text-[10px] text-ink-muted">
                  .md dengan seluruh catatan
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={exportPdf}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>
                Print / Simpan PDF
                <span className="block text-[10px] text-ink-muted">
                  Cetak seluruh isi catatan
                </span>
              </span>
            </button>
          </div>
        )}

        {menu === "more" && (
          <div className="animate-fade-in absolute top-full right-0 z-40 mt-1 w-56 overflow-hidden rounded-lg border border-line bg-[#252525] p-1 shadow-2xl shadow-black/50">
            <button
              type="button"
              onClick={() => void rerunSummary()}
              disabled={rerunning}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink disabled:opacity-50"
            >
              {rerunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              Re-run Summary
            </button>
            <button
              type="button"
              onClick={() => void copyLink()}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
            >
              <Link2 className="h-3.5 w-3.5" />
              Copy link catatan
            </button>
            <div className="my-1 border-t border-line" />
            <button
              type="button"
              onClick={() => {
                setMenu(null);
                setDeleteOpen(true);
              }}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs text-rec transition-colors hover:bg-rec/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Hapus rekaman
            </button>
          </div>
        )}
      </div>
    </div>
  );

  if (loading) {
    return (
      <div className={embedded ? "" : "min-h-screen bg-canvas"}>
        {topBar}
        <div className="animate-pulse space-y-4 p-5 sm:p-8">
          <div className="h-10 w-10 rounded-lg bg-elevated" />
          <div className="h-8 w-2/3 rounded bg-elevated" />
          <div className="h-3 w-1/3 rounded bg-elevated" />
          <div className="mt-6 h-20 rounded-lg bg-elevated" />
          <div className="h-32 rounded-lg bg-elevated" />
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className={embedded ? "" : "min-h-screen bg-canvas"}>
        {topBar}
        <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
          <AlertCircle className="h-8 w-8 text-rec" />
          <p className="mt-3 text-sm font-medium text-ink">
            Gagal memuat catatan
          </p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-ink-secondary">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadMeeting();
            }}
            className="mt-4 inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Coba lagi
          </button>
        </div>
      </div>
    );
  }

  if (!meeting) {
    return (
      <div className={embedded ? "" : "min-h-screen bg-canvas"}>
        {topBar}
        <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
          <FileText className="h-8 w-8 text-ink-muted" />
          <p className="mt-3 text-sm font-medium text-ink">
            Rekaman tidak ditemukan
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Catatan ini mungkin sudah dihapus dari Supabase.
          </p>
          <Link
            href="/"
            className="mt-4 rounded-md border border-line px-3 py-1.5 text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
          >
            Kembali ke dashboard
          </Link>
        </div>
      </div>
    );
  }

  const processing =
    meeting.status === "transcribing" ||
    meeting.status === "summarizing" ||
    meeting.status === "recording" ||
    meeting.status === "uploading";
  const minutes =
    meeting.duration_seconds > 0
      ? Math.max(1, Math.round(meeting.duration_seconds / 60))
      : 0;

  return (
    <div className={embedded ? "bg-panel" : "min-h-screen bg-canvas"}>
      {topBar}

      <div
        className={
          embedded
            ? "mx-auto max-w-3xl px-4 pb-16 sm:px-5"
            : "mx-auto max-w-4xl px-4 pb-20 sm:px-6"
        }
      >
        <div className="no-print">
          <div className="pt-6 sm:pt-8">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-panel text-rec shadow-sm">
              <Mic className="h-5 w-5" />
            </div>

            <div className="mt-3 flex flex-wrap items-start justify-between gap-2">
              <input
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
                onBlur={() => void saveMetadata()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                  if (event.key === "Escape") {
                    setTitleDraft(meeting.title);
                    event.currentTarget.blur();
                  }
                }}
                maxLength={200}
                aria-label="Judul catatan"
                title={titleDraft}
                className={`min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 py-0.5 font-bold tracking-tight text-ink transition-colors hover:bg-elevated/50 focus:border-line focus:bg-canvas focus:ring-2 focus:ring-brand/20 focus:outline-none ${
                  embedded ? "text-xl sm:text-2xl" : "text-3xl sm:text-[32px]"
                }`}
                placeholder="Judul catatan"
              />
              <div className="flex shrink-0 items-center gap-2 pt-1.5">
                {savingMeta && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-muted" />
                )}
                <StatusBadge
                  status={meeting.status}
                  label={
                    meeting.status === "transcribing" && meeting.transcript
                      ? "Transcribing"
                      : undefined
                  }
                />
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">
              <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2">
                <dt className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                  <Tag className="h-3 w-3" />
                  Course
                </dt>
                <dd>
                  <input
                    value={courseDraft}
                    onChange={(event) => setCourseDraft(event.target.value)}
                    onBlur={() => void saveMetadata()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        event.currentTarget.blur();
                      }
                    }}
                    maxLength={80}
                    aria-label="Mata kuliah"
                    className="w-full max-w-[220px] rounded border border-transparent bg-transparent px-1 py-0.5 text-[13px] text-ink-secondary transition-colors hover:bg-elevated/50 focus:border-line focus:bg-canvas focus:ring-2 focus:ring-brand/20 focus:outline-none"
                    placeholder="Umum"
                  />
                </dd>
              </div>
              <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2">
                <dt className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                  <CalendarDays className="h-3 w-3" />
                  Date
                </dt>
                <dd className="truncate text-[13px] text-ink-secondary">
                  {formatDateTime(meeting.recorded_at)}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2">
                <dt className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                  <Clock3 className="h-3 w-3" />
                  Duration
                </dt>
                <dd className="font-mono text-[13px] text-ink-secondary">
                  {formatDuration(meeting.duration_seconds)}
                  {minutes > 0 && (
                    <span className="ml-1.5 font-sans text-[11px] text-ink-muted">
                      ({minutes} menit)
                    </span>
                  )}
                </dd>
              </div>
              <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2">
                <dt className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                  <Mic className="h-3 w-3" />
                  Audio Source
                </dt>
                <dd className="text-[13px] text-ink-secondary">
                  {audioSourceLabel(meeting.audio_source)}
                </dd>
              </div>
            </dl>
          </div>

          {processing && (
            <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-warn/25 bg-warn/5 p-3">
              <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-warn" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-[#f3d4b8]">
                  AI masih memproses rekaman ini.
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-ink-secondary">
                  Summary dan transkrip akan muncul otomatis. Muat ulang untuk
                  melihat progres terbaru.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRefreshing(true);
                  void loadMeeting();
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
              >
                <RefreshCw
                  className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`}
                />
                Refresh
              </button>
            </div>
          )}

          {meeting.status === "failed" && (
            <div className="mt-5 flex flex-col gap-3 rounded-lg border border-rec/25 bg-rec/5 p-3 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rec" />
                <div>
                  <p className="text-xs font-medium text-[#f3c3c3]">
                    Proses AI terakhir gagal.
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-ink-secondary">
                    {meeting.transcript
                      ? "Transkrip tersimpan di bawah. Anda bisa membuat ulang ringkasan tanpa merekam ulang."
                      : "Belum ada transkrip yang tersimpan. Rekam ulang atau coba proses lagi dari panel rekaman."}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {!meeting.transcript && (
                  <button
                    type="button"
                    onClick={() => {
                      setTab("transcript");
                      setEditingTranscript(true);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink transition-colors hover:bg-elevated"
                  >
                    <PenLine className="h-3 w-3" />
                    Tempel Transkrip Manual
                  </button>
                )}
                {meeting.transcript && (
                  <button
                    type="button"
                    onClick={() => void rerunSummary()}
                    disabled={rerunning}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink transition-colors hover:bg-elevated disabled:opacity-50"
                  >
                    {rerunning ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3 w-3" />
                    )}
                    Re-run Summary
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="mt-5">
            <AudioPlayer
              key={meeting.audio_url}
              src={meeting.audio_url}
              title={`${meeting.title} · audio asli`}
              fallbackDuration={meeting.duration_seconds}
              downloadFilename={`${slugify(meeting.title)}.webm`}
            />
          </div>

          <div className="mt-6 flex gap-1 overflow-x-auto border-b border-line">
            {TABS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-[13px] transition-colors duration-150 ${
                    active
                      ? "border-brand text-ink"
                      : "border-transparent text-ink-secondary hover:text-ink"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                  {item.key === "summary" && actionItems.length > 0 && (
                    <span className="ml-0.5 rounded-full bg-elevated px-1.5 py-0.5 font-mono text-[9px] text-ink-muted">
                      {actionItems.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="no-print pt-5">
          {tab === "summary" && (
            <div className="space-y-7">
              <section>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-ink">
                    <CheckCheck className="h-4 w-4 text-success" />
                    Action Items
                  </h2>
                  <span className="text-[10px] text-ink-muted">
                    {actionItems.filter((item) => item.done).length}/
                    {actionItems.length} selesai
                  </span>
                </div>

                {actionItems.length ? (
                  <ul className="space-y-0.5">
                    {actionItems.map((item) => (
                      <li key={item.id}>
                        <label
                          className={`group flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors duration-150 hover:bg-elevated ${
                            savingItems ? "cursor-wait" : ""
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={item.done}
                            onChange={() => void toggleActionItem(item.id)}
                            disabled={savingItems}
                            className="peer sr-only"
                          />
                          <span
                            aria-hidden
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors duration-150 ${
                              item.done
                                ? "border-brand bg-brand text-white"
                                : "border-line bg-canvas text-transparent group-hover:border-ink-muted"
                            }`}
                          >
                            <Check className="h-3 w-3" />
                          </span>
                          <span
                            className={`min-w-0 flex-1 text-[14px] leading-relaxed transition-colors ${
                              item.done
                                ? "text-ink-muted line-through"
                                : "text-ink-secondary"
                            }`}
                          >
                            {item.text}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="rounded-lg border border-dashed border-line px-4 py-5 text-center">
                    <p className="text-xs text-ink-muted">
                      Tidak ada tugas/praktikum/deadline yang terdeteksi pada
                      transkrip.
                    </p>
                  </div>
                )}
              </section>

              <section>
                <h2 className="mb-2 flex items-center gap-2 text-[17px] font-semibold tracking-tight text-ink">
                  <Sparkles className="h-4 w-4 text-brand" />
                  Ringkasan Materi
                </h2>
                {meeting.summary?.trim() ? (
                  <Markdown content={meeting.summary} />
                ) : (
                  <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center">
                    <Sparkles className="mx-auto h-5 w-5 text-ink-muted" />
                    <p className="mt-2 text-xs text-ink-muted">
                      {processing
                        ? "Ringkasan sedang dibuat oleh AI..."
                        : "Ringkasan belum tersedia untuk rekaman ini."}
                    </p>
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === "notes" && (
            <section>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-ink">
                  <PenLine className="h-4 w-4 text-ink-secondary" />
                  Catatan Pribadi
                </h2>
                <div className="flex items-center gap-2 text-[10px] text-ink-muted">
                  <span className="font-mono">{wordCount} kata</span>
                  <span className="text-ink-muted">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    {notesStatus === "saving" ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Menyimpan...
                      </>
                    ) : notesStatus === "saved" ? (
                      <>
                        <Check className="h-3 w-3 text-success" />
                        Tersimpan
                      </>
                    ) : notesStatus === "error" ? (
                      <>
                        <AlertCircle className="h-3 w-3 text-rec" />
                        Gagal menyimpan
                      </>
                    ) : (
                      <>
                        <Cloud className="h-3 w-3" />
                        Auto-save ke Supabase
                      </>
                    )}
                  </span>
                </div>
              </div>

              <textarea
                value={notesDraft}
                onChange={(event) => {
                  const value = event.target.value;
                  setNotesDraft(value);
                  notesDraftRef.current = value;
                  setNotesDirty(true);
                  setNotesStatus("idle");
                }}
                placeholder="Tulis catatan tambahan, istilah penting, atau pertanyaan untuk dosen...&#10;&#10;Mendukung teks bebas/Markdown. Perubahan tersimpan otomatis."
                className="min-h-[380px] w-full resize-y rounded-lg border border-line bg-panel p-4 text-[14px] leading-[1.7] text-ink placeholder:text-ink-muted focus:border-brand/50 focus:ring-2 focus:ring-brand/15 focus:outline-none"
                spellCheck
              />

              <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-ink-muted">
                <span>Ctrl/Cmd + S untuk menyimpan manual</span>
                {notesDirty && <span className="text-warn">Perubahan belum disimpan</span>}
              </div>
            </section>
          )}

          {tab === "transcript" && (
            <section>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-ink">
                    <Mic className="h-4 w-4 text-ink-secondary" />
                    Transcript
                  </h2>
                  <p className="mt-0.5 text-[10px] text-ink-muted">
                    Timestamp diperkirakan dari durasi rekaman.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {editingTranscript ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setTranscriptDraft(meeting.transcript ?? "");
                          setEditingTranscript(false);
                        }}
                        disabled={savingTranscript}
                        className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink-secondary transition-colors hover:bg-elevated hover:text-ink disabled:opacity-40"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveTranscript()}
                        disabled={savingTranscript}
                        className="inline-flex items-center gap-1.5 rounded-md bg-brand px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-[#1c72c7] disabled:opacity-50"
                      >
                        {savingTranscript ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        Simpan
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setTranscriptDraft(meeting.transcript ?? "");
                          setEditingTranscript(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
                      >
                        <PenLine className="h-3.5 w-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyTranscript()}
                        disabled={!meeting.transcript}
                        className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink-secondary transition-colors hover:bg-elevated hover:text-ink disabled:opacity-40"
                      >
                        {copied ? (
                          <Check className="h-3.5 w-3.5 text-success" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copied ? "Copied!" : "Copy All Transcript"}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {editingTranscript ? (
                <div className="space-y-2">
                  <textarea
                    value={transcriptDraft}
                    onChange={(event) => setTranscriptDraft(event.target.value)}
                    placeholder="Tempel transkrip dari Zoom/Meet, subtitle, atau ketik manual di sini..."
                    className="min-h-[360px] w-full resize-y rounded-lg border border-line bg-panel p-4 text-[13.5px] leading-[1.75] text-ink-secondary placeholder:text-ink-muted focus:border-brand/50 focus:ring-2 focus:ring-brand/15 focus:outline-none"
                  />
                  <p className="text-[10px] leading-relaxed text-ink-muted">
                    Berguna jika transkripsi otomatis sedang tidak bisa
                    memproses audio. Simpan transkrip ini, lalu gunakan{" "}
                    <span className="text-ink-secondary">Re-run Summary</span>{" "}
                    untuk membuat ringkasan dan action items dari teks tersebut.
                  </p>
                </div>
              ) : meeting.transcript?.trim() ? (
                <div className="space-y-4 rounded-lg border border-line bg-panel p-4">
                  {transcriptBlocks.map((block, index) => (
                    <div key={index} className="flex gap-3">
                      <span className="w-[60px] shrink-0 pt-0.5 font-mono text-[10px] text-ink-muted">
                        [{formatDuration(block.time)}]
                      </span>
                      <div className="min-w-0 flex-1">
                        {block.label && (
                          <p className="mb-0.5 text-[10px] font-medium tracking-wide text-brand/80 uppercase">
                            {block.label}
                          </p>
                        )}
                        <p className="text-[13.5px] leading-[1.75] whitespace-pre-wrap text-ink-secondary">
                          {block.text}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-line px-4 py-12 text-center">
                  <Mic className="mx-auto h-5 w-5 text-ink-muted" />
                  <p className="mt-2 text-xs text-ink-muted">
                    {processing
                      ? "Transkrip sedang diproses..."
                      : "Transkrip belum tersedia untuk rekaman ini."}
                  </p>
                  {!processing && (
                    <button
                      type="button"
                      onClick={() => setEditingTranscript(true)}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
                    >
                      <PenLine className="h-3 w-3" />
                      Tempel transkrip manual
                    </button>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Print-only full document (Summary + Notes + Transcript). */}
      <div className="hidden print:block print:px-8 print:py-6">
        <h1 className="text-2xl font-bold">{meeting.title}</h1>
        <p className="mt-1 text-sm">
          {meeting.course_name} · {formatDateTime(meeting.recorded_at)} ·{" "}
          {formatDuration(meeting.duration_seconds)} ·{" "}
          {audioSourceLabel(meeting.audio_source)}
        </p>

        <h2 className="mt-6 text-lg font-semibold">Action Items</h2>
        {actionItems.length ? (
          <ul className="mt-2 list-disc pl-5 text-sm">
            {actionItems.map((item) => (
              <li key={item.id}>
                [{item.done ? "x" : " "}] {item.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm">Tidak ada action items.</p>
        )}

        <h2 className="mt-6 text-lg font-semibold">Ringkasan Materi</h2>
        {meeting.summary?.trim() ? (
          <Markdown content={meeting.summary} />
        ) : (
          <p className="mt-1 text-sm">Ringkasan belum tersedia.</p>
        )}

        <h2 className="mt-6 text-lg font-semibold print-page-break">
          Catatan Pribadi
        </h2>
        <p className="mt-1 text-sm whitespace-pre-wrap">
          {meeting.user_notes?.trim() || "Belum ada catatan."}
        </p>

        <h2 className="mt-6 text-lg font-semibold print-page-break">
          Transcript
        </h2>
        <p className="mt-1 text-sm whitespace-pre-wrap">
          {meeting.transcript?.trim() || "Transkrip belum tersedia."}
        </p>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title="Hapus rekaman ini?"
        description={
          <>
            <span className="font-medium text-ink">{meeting.title}</span> akan
            dihapus dari database dan file audionya dihapus dari bucket{" "}
            <code className="font-mono text-ink-secondary">recordings</code>.
          </>
        }
        confirmLabel="Hapus permanen"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}
