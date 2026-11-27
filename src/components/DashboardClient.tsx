"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowUpDown,
  CalendarDays,
  Download,
  Folder,
  LayoutList,
  Mic,
  NotebookPen,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { MeetingDetail } from "@/components/MeetingDetail";
import { RecorderModal } from "@/components/RecorderModal";
import { StatusBadge } from "@/components/StatusBadge";
import { useToast } from "@/components/ToastProvider";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { deleteMeetingFully, listMeetings } from "@/lib/db";
import {
  downloadUrl,
  formatDate,
  formatDurationShort,
  meetingSearchText,
} from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/supabase";
import type { Meeting } from "@/lib/types";

type SortMode = "newest" | "oldest" | "title";

const SITE_NAME = process.env.NEXT_PUBLIC_SITE_NAME || "KuliahNotes AI";

export function DashboardClient() {
  const router = useRouter();
  const { toast } = useToast();
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(
    isSupabaseConfigured
      ? null
      : "Supabase belum dikonfigurasi. Isi NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_ANON_KEY di .env.local.",
  );
  const [search, setSearch] = useState("");
  const [courseFilter, setCourseFilter] = useState("all");
  const [sort, setSort] = useState<SortMode>("newest");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Meeting | null>(null);
  const [deleting, setDeleting] = useState(false);
  const requestIdRef = useRef(0);

  const loadMeetings = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    try {
      const rows = await listMeetings();
      if (requestIdRef.current !== requestId) return;
      setMeetings(rows);
      setSelectedId((current) =>
        current && rows.some((row) => row.id === current) ? current : null,
      );
      setError(null);
    } catch (loadError) {
      if (requestIdRef.current !== requestId) return;
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Gagal memuat daftar rekaman.",
      );
    } finally {
      if (requestIdRef.current === requestId) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    // Defer the initial fetch one tick so the skeleton paints before data arrives.
    const timer = window.setTimeout(() => {
      void loadMeetings();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadMeetings]);

  const courses = useMemo(
    () =>
      Array.from(
        new Set(
          meetings
            .map((meeting) => meeting.course_name?.trim())
            .filter((item): item is string => Boolean(item)),
        ),
      ).sort((a, b) => a.localeCompare(b, "id")),
    [meetings],
  );

  const filteredMeetings = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = meetings.filter((meeting) => {
      if (courseFilter !== "all" && meeting.course_name !== courseFilter) {
        return false;
      }
      if (!needle) return true;
      return meetingSearchText(meeting).includes(needle);
    });

    return rows.sort((a, b) => {
      if (sort === "title") return a.title.localeCompare(b.title, "id");
      const aTime = new Date(a.recorded_at).getTime();
      const bTime = new Date(b.recorded_at).getTime();
      return sort === "oldest" ? aTime - bTime : bTime - aTime;
    });
  }, [meetings, search, courseFilter, sort]);

  const selectedMeeting =
    meetings.find((meeting) => meeting.id === selectedId) ?? null;

  const handleRowClick = (meeting: Meeting) => {
    if (isDesktop) {
      setSelectedId(meeting.id);
    } else {
      router.push(`/meeting/${meeting.id}`);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteMeetingFully(deleteTarget);
      setMeetings((current) =>
        current.filter((meeting) => meeting.id !== deleteTarget.id),
      );
      if (selectedId === deleteTarget.id) setSelectedId(null);
      toast("Rekaman dan file audio berhasil dihapus.", "success");
      setDeleteTarget(null);
    } catch (deleteError) {
      toast(
        deleteError instanceof Error
          ? deleteError.message
          : "Gagal menghapus rekaman.",
        "error",
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas">
      <header className="no-print border-b border-line bg-canvas/95 backdrop-blur">
        <div className="mx-auto flex h-12 max-w-[1500px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-panel text-rec">
              <Mic className="h-3.5 w-3.5" />
            </div>
            <span className="truncate text-[13px] font-medium text-ink">
              {SITE_NAME}
            </span>
            <span className="hidden rounded border border-line bg-panel px-1.5 py-0.5 text-[10px] text-ink-muted sm:inline">
              Free AI
            </span>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-ink-muted">
            <span className="hidden items-center gap-1 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              Supabase connected
            </span>
            <span className="rounded px-2 py-1 text-ink-muted">
              Gemini + OpenRouter
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1500px] px-3 pt-6 pb-16 sm:px-6 sm:pt-8">
        <div className="mb-5 flex flex-col gap-4">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <div className="mb-1.5 flex items-center gap-2 text-xs text-ink-muted">
                <Folder className="h-3.5 w-3.5" />
                Workspace
              </div>
              <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight text-ink sm:text-[34px]">
                <NotebookPen className="h-7 w-7 text-ink-secondary" />
                Kuliah
              </h1>
              <p className="mt-1 text-sm text-ink-secondary">
                Rekam kuliah, simpan audio di cloud, dan biarkan AI menulis
                catatannya.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRecorderOpen(true)}
              className="inline-flex items-center justify-center gap-2 rounded-md bg-brand px-3.5 py-2 text-sm font-medium text-white shadow-sm shadow-brand/20 transition-colors duration-150 hover:bg-[#1c72c7]"
            >
              <Plus className="h-4 w-4" />
              New Recording
            </button>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari judul, mata kuliah, atau isi ringkasan..."
                className="w-full rounded-md border border-line bg-panel py-2 pr-3 pl-8 text-sm text-ink placeholder:text-ink-muted focus:border-brand/60 focus:ring-2 focus:ring-brand/20 focus:outline-none"
                aria-label="Cari rekaman"
              />
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1 sm:flex-none">
                <select
                  value={courseFilter}
                  onChange={(event) => setCourseFilter(event.target.value)}
                  className="w-full appearance-none rounded-md border border-line bg-panel py-2 pr-8 pl-3 text-sm text-ink-secondary focus:border-brand/60 focus:ring-2 focus:ring-brand/20 focus:outline-none sm:w-[170px]"
                  aria-label="Filter mata kuliah"
                >
                  <option value="all">Semua mata kuliah</option>
                  {courses.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <LayoutList className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
              </div>
              <div className="relative flex-1 sm:flex-none">
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortMode)}
                  className="w-full appearance-none rounded-md border border-line bg-panel py-2 pr-8 pl-3 text-sm text-ink-secondary focus:border-brand/60 focus:ring-2 focus:ring-brand/20 focus:outline-none sm:w-[145px]"
                  aria-label="Urutkan rekaman"
                >
                  <option value="newest">Terbaru</option>
                  <option value="oldest">Terlama</option>
                  <option value="title">Judul A–Z</option>
                </select>
                <ArrowUpDown className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
              </div>
              <button
                type="button"
                onClick={() => void loadMeetings()}
                className="inline-flex items-center justify-center rounded-md border border-line bg-panel px-2.5 text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
                title="Muat ulang"
                aria-label="Muat ulang daftar"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                />
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-3 rounded-lg border border-rec/25 bg-rec/5 p-4">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rec" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-[#f3c3c3]">
                Tidak dapat memuat data
              </p>
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                {error}
              </p>
              <p className="mt-1.5 text-[11px] text-ink-muted">
                Jalankan SQL pada{" "}
                <code className="rounded bg-elevated px-1 py-0.5 font-mono text-[10px] text-ink-secondary">
                  supabase/schema.sql
                </code>{" "}
                di Supabase SQL Editor, lalu tekan muat ulang.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadMeetings()}
              className="shrink-0 rounded-md border border-line px-2.5 py-1.5 text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
            >
              Coba lagi
            </button>
          </div>
        )}

        <div className="lg:grid lg:grid-cols-[minmax(0,46%)_minmax(0,54%)] lg:items-start lg:gap-4">
          <section
            className={`overflow-hidden rounded-lg border border-line bg-panel ${
              selectedId && isDesktop ? "" : ""
            }`}
          >
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs font-medium text-ink-secondary">
                <LayoutList className="h-3.5 w-3.5" />
                Table
              </div>
              <span className="font-mono text-[10px] text-ink-muted">
                {filteredMeetings.length} rekaman
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full table-fixed border-collapse text-left">
                <thead>
                  <tr className="border-b border-line text-[11px] text-ink-muted">
                    <th className="px-4 py-2 font-medium">Meeting name</th>
                    <th className="hidden w-[132px] px-3 py-2 font-medium sm:table-cell">
                      Course
                    </th>
                    <th className="hidden w-[108px] px-3 py-2 font-medium md:table-cell">
                      Date
                    </th>
                    <th className="w-[104px] px-3 py-2 font-medium">Status</th>
                    <th className="w-[76px] px-3 py-2 text-right font-medium">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {loading &&
                    Array.from({ length: 5 }).map((_, index) => (
                      <tr key={index} className="border-b border-line/70">
                        <td className="px-4 py-3" colSpan={5}>
                          <div className="flex items-center gap-3">
                            <div className="h-7 w-7 animate-pulse rounded bg-elevated" />
                            <div className="flex-1 space-y-1.5">
                              <div className="h-3 w-2/5 animate-pulse rounded bg-elevated" />
                              <div className="h-2.5 w-1/4 animate-pulse rounded bg-elevated" />
                            </div>
                          </div>
                        </td>
                      </tr>
                    ))}

                  {!loading &&
                    filteredMeetings.map((meeting) => {
                      const selected = selectedId === meeting.id;
                      return (
                        <tr
                          key={meeting.id}
                          onClick={() => handleRowClick(meeting)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              handleRowClick(meeting);
                            }
                          }}
                          tabIndex={0}
                          role="button"
                          aria-current={selected ? "true" : undefined}
                          className={`group cursor-pointer border-b border-line/70 border-l-2 transition-colors duration-100 focus:outline-none ${
                            selected
                              ? "border-l-brand bg-brand/[0.07]"
                              : "border-l-transparent hover:bg-elevated/70 focus:bg-elevated/70"
                          }`}
                        >
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-line bg-canvas text-ink-muted group-hover:text-ink-secondary">
                                <Mic className="h-3.5 w-3.5" />
                              </div>
                              <div className="min-w-0">
                                <p className="truncate text-[13px] font-medium text-ink">
                                  {meeting.title || "Tanpa judul"}
                                </p>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-ink-muted sm:hidden">
                                  <span className="truncate">
                                    {meeting.course_name}
                                  </span>
                                  <span>·</span>
                                  <span className="shrink-0">
                                    {formatDate(meeting.recorded_at, {
                                      year: undefined,
                                    })}
                                  </span>
                                </div>
                                <p className="mt-0.5 hidden items-center gap-1.5 text-[10px] text-ink-muted sm:flex">
                                  <CalendarDays className="h-2.5 w-2.5" />
                                  {formatDurationShort(
                                    meeting.duration_seconds,
                                  )}{" "}
                                  rekaman
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="hidden px-3 py-2.5 sm:table-cell">
                            <span className="inline-flex max-w-[130px] items-center rounded-full border border-line bg-canvas px-2 py-0.5 text-[10px] text-ink-secondary">
                              <span className="truncate">
                                {meeting.course_name || "Umum"}
                              </span>
                            </span>
                          </td>
                          <td className="hidden px-3 py-2.5 text-[11px] whitespace-nowrap text-ink-secondary md:table-cell">
                            {formatDate(meeting.recorded_at, {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusBadge status={meeting.status} />
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center justify-end gap-0.5">
                              {meeting.audio_url && (
                                <a
                                  href={downloadUrl(
                                    meeting.audio_url,
                                    `${meeting.title || "rekaman"}.webm`,
                                  )}
                                  download
                                  onClick={(event) => event.stopPropagation()}
                                  className="rounded p-1.5 text-ink-muted transition-colors hover:bg-elevated hover:text-success"
                                  title="Download audio"
                                  aria-label="Download audio"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setDeleteTarget(meeting);
                                }}
                                className="rounded p-1.5 text-ink-muted transition-colors hover:bg-elevated hover:text-rec"
                                title="Hapus rekaman"
                                aria-label="Hapus rekaman"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {!loading && !filteredMeetings.length && !error && (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-elevated text-ink-muted">
                  {meetings.length ? (
                    <Search className="h-5 w-5" />
                  ) : (
                    <Sparkles className="h-5 w-5" />
                  )}
                </div>
                <p className="mt-3 text-sm font-medium text-ink">
                  {meetings.length
                    ? "Tidak ada rekaman yang cocok"
                    : "Belum ada rekaman kuliah"}
                </p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-ink-muted">
                  {meetings.length
                    ? "Coba kata kunci lain atau ubah filter mata kuliah."
                    : "Mulai rekam kuliah pertama Anda. Audio akan diunggah ke Supabase setelah selesai."}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (meetings.length) {
                      setSearch("");
                      setCourseFilter("all");
                    } else {
                      setRecorderOpen(true);
                    }
                  }}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
                >
                  {meetings.length ? (
                    "Reset filter"
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      New Recording
                    </>
                  )}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setRecorderOpen(true)}
              className="flex w-full items-center gap-2 border-t border-line px-4 py-2.5 text-left text-xs text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
            >
              <Plus className="h-3.5 w-3.5" />
              New meeting
            </button>
          </section>

          <section className="mt-4 hidden min-h-[560px] overflow-hidden rounded-lg border border-line bg-panel lg:mt-0 lg:block lg:h-[calc(100vh-190px)] lg:overflow-y-auto">
            {selectedMeeting ? (
              <MeetingDetail
                key={selectedMeeting.id}
                meetingId={selectedMeeting.id}
                embedded
                onClose={() => setSelectedId(null)}
                onDeleted={() => {
                  setMeetings((current) =>
                    current.filter((item) => item.id !== selectedMeeting.id),
                  );
                  setSelectedId(null);
                }}
                onUpdated={() => void loadMeetings()}
              />
            ) : (
              <div className="flex h-full min-h-[520px] flex-col items-center justify-center px-8 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-canvas text-ink-muted">
                  <NotebookPen className="h-5 w-5" />
                </div>
                <h2 className="mt-3 text-sm font-medium text-ink">
                  Pilih rekaman untuk melihat catatan
                </h2>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-ink-muted">
                  Klik salah satu baris di tabel. Panel ini menampilkan audio,
                  summary, action items, notes, dan transkrip.
                </p>
                <div className="mt-4 flex items-center gap-2 text-[11px] text-ink-muted">
                  <span className="rounded border border-line bg-canvas px-2 py-1">
                    Summary
                  </span>
                  <span className="rounded border border-line bg-canvas px-2 py-1">
                    Notes
                  </span>
                  <span className="rounded border border-line bg-canvas px-2 py-1">
                    Transcript
                  </span>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>

      {recorderOpen && (
        <RecorderModal
          onClose={() => setRecorderOpen(false)}
          onOpenMeeting={(id) => {
            setRecorderOpen(false);
            router.push(`/meeting/${id}`);
          }}
          onRefresh={() => void loadMeetings()}
          courses={courses}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus rekaman ini?"
        description={
          <>
            <span className="font-medium text-ink">
              {deleteTarget?.title || "Rekaman"}
            </span>{" "}
            akan dihapus dari tabel{" "}
            <code className="font-mono text-ink-secondary">meetings</code> dan
            file audionya dihapus permanen dari bucket{" "}
            <code className="font-mono text-ink-secondary">recordings</code>.
          </>
        }
        confirmLabel="Hapus permanen"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
