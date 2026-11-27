"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  AudioLines,
  Check,
  CheckCircle2,
  Circle,
  CloudUpload,
  Download,
  FileAudio,
  FolderOpen,
  HardDrive,
  Loader2,
  Lock,
  Mic,
  MonitorUp,
  Pause,
  Play,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { AudioPlayer } from "@/components/AudioPlayer";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { LevelMeter } from "@/components/LevelMeter";
import { useToast } from "@/components/ToastProvider";
import { StatusBadge } from "@/components/StatusBadge";
import { isLoopbackLabel } from "@/lib/audio";
import {
  AUDIO_BITS_PER_SECOND,
  CHUNK_TIMESLICE_MS,
  downloadUrl,
  formatDate,
  formatDuration,
  normalizeActionItems,
  slugify,
} from "@/lib/constants";
import {
  createMeeting,
  updateMeeting,
} from "@/lib/db";
import {
  deleteSession,
  getSessionChunks,
  listSessions,
  type RecordingSessionMeta,
} from "@/lib/idb";
import { requestSummary, transcribeChunks } from "@/lib/pipeline";
import { uploadRecording, type UploadedAudio } from "@/lib/storage";
import type { PipelineProgress, RecordingSource } from "@/lib/types";
import {
  useAudioRecorder,
  type StopRecordingResult,
} from "@/hooks/useAudioRecorder";

type Phase = "idle" | "recording" | "processing" | "review" | "done" | "error";

interface RecorderModalProps {
  onClose: () => void;
  onOpenMeeting: (id: string) => void;
  onRefresh: () => void;
  courses?: string[];
}

const STAGES = [
  { key: "uploading", label: "Upload ke Supabase", icon: CloudUpload },
  { key: "transcribing", label: "Transkripsi audio", icon: FileAudio },
  { key: "summarizing", label: "Summary & Action Items", icon: Sparkles },
  { key: "saving", label: "Simpan catatan", icon: Save },
] as const;

const MINUTE_MS = CHUNK_TIMESLICE_MS / 60_000;
const APPROX_BYTES_PER_SECOND = AUDIO_BITS_PER_SECOND / 8;

export function RecorderModal({
  onClose,
  onOpenMeeting,
  onRefresh,
  courses = [],
}: RecorderModalProps) {
  const recorder = useAudioRecorder();
  const { toast } = useToast();

  const [phase, setPhase] = useState<Phase>("idle");
  const [title, setTitle] = useState("");
  const [course, setCourse] = useState("");
  const [source, setSource] = useState<RecordingSource>("mic");
  const [deviceId, setDeviceId] = useState("default");
  const [progress, setProgress] = useState<PipelineProgress>({
    stage: "uploading",
    percent: 0,
    message: "Menyiapkan...",
  });
  const [result, setResult] = useState<StopRecordingResult | null>(null);
  const [uploaded, setUploaded] = useState<UploadedAudio | null>(null);
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recoverable, setRecoverable] = useState<RecordingSessionMeta | null>(
    null,
  );
  const [recovering, setRecovering] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [partialWarning, setPartialWarning] = useState(false);
  const runningRef = useRef(false);

  const isLocked = phase === "processing";
  const isRecording = phase === "recording";
  const selectedDevice = recorder.inputDevices.find(
    (device) => device.deviceId === deviceId,
  );
  const loopbackSelected = isLoopbackLabel(selectedDevice?.label);

  const refreshDevices = recorder.refreshDevices;

  useEffect(() => {
    // Defer one tick so the first paint is not blocked by device enumeration.
    const timer = window.setTimeout(() => void refreshDevices(), 0);
    if (typeof navigator === "undefined" || !navigator.mediaDevices) {
      return () => window.clearTimeout(timer);
    }
    const handler = () => void refreshDevices();
    navigator.mediaDevices.addEventListener("devicechange", handler);
    return () => {
      window.clearTimeout(timer);
      navigator.mediaDevices.removeEventListener("devicechange", handler);
    };
  }, [refreshDevices]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const sessions = await listSessions();
        for (const session of sessions) {
          const chunks = await getSessionChunks(session.id);
          if (chunks.length > 0) {
            if (!cancelled) setRecoverable({ ...session, chunkCount: chunks.length });
            break;
          }
        }
      } catch {
        // IndexedDB may be unavailable (private mode) — recovery is optional.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const active =
      recorder.status === "recording" ||
      recorder.status === "paused" ||
      phase === "processing" ||
      phase === "review";
    if (!active) return;

    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [recorder.status, phase]);

  useEffect(() => {
    if (!recorder.streamEnded) return;
    toast(
      phase === "recording"
        ? "Audio tab berhenti dibagikan. Rekaman tetap berjalan dari mikrofon."
        : "Berbagi tab/sistem berhenti. Klik Tes Tab + Mic lagi untuk memilih sumber.",
      "warning",
    );
  }, [recorder.streamEnded, toast, phase]);

  const stageIndex = useMemo(() => {
    const index = STAGES.findIndex((stage) => stage.key === progress.stage);
    return progress.stage === "done" ? STAGES.length : Math.max(0, index);
  }, [progress.stage]);

  const startRecording = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      toast("Isi judul sesi kuliah terlebih dahulu.", "warning");
      return;
    }
    const cleanCourse = course.trim() || "Umum";
    const sessionId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    try {
      await recorder.start({
        sessionId,
        title: cleanTitle,
        course: cleanCourse,
        source,
        deviceId: deviceId === "default" ? undefined : deviceId,
      });
      setTitle(cleanTitle);
      setCourse(cleanCourse);
      setPhase("recording");
    } catch {
      // recorder.error already contains a friendly message
    }
  };

  const handleTestMic = async () => {
    if (recorder.isPreviewing || recorder.status === "requesting") {
      recorder.stopPreview();
      return;
    }
    await recorder.startPreview(
      deviceId === "default" ? undefined : deviceId,
      source,
    );
  };

  const selectSource = (next: RecordingSource) => {
    if (next === source) return;
    if (recorder.isPreviewing || recorder.status === "requesting") {
      recorder.stopPreview();
    }
    setSource(next);
  };

  const handleDeviceChange = (next: string) => {
    setDeviceId(next);
    if (recorder.isPreviewing) {
      void recorder.startPreview(
        next === "default" ? undefined : next,
        source,
      );
    }
  };

  const processRecording = useCallback(
    async (input: {
      recording: StopRecordingResult;
      title: string;
      course: string;
      source: RecordingSource;
      existingUpload?: UploadedAudio | null;
      existingMeetingId?: string | null;
    }) => {
      if (runningRef.current) return;
      runningRef.current = true;

      const { recording } = input;
      const cleanTitle = input.title.trim() || "Rekaman Kuliah";
      const cleanCourse = input.course.trim() || "Umum";
      let currentMeetingId = input.existingMeetingId ?? null;
      let currentUpload = input.existingUpload ?? null;

      setPhase("processing");
      setErrorMessage(null);
      setPartialWarning(false);
      setProgress({
        stage: "uploading",
        percent: currentUpload ? 12 : 3,
        message: currentUpload
          ? "Audio sudah tersimpan. Memulai transkripsi..."
          : "Menggabungkan potongan audio dan mengunggah ke Supabase...",
      });

      try {
        if (!currentUpload) {
          const uploadedAudio = await uploadRecording(
            recording.blob,
            cleanTitle,
          );
          currentUpload = uploadedAudio;
          setUploaded(uploadedAudio);
          onRefresh();
        }

        if (!currentMeetingId) {
          const meeting = await createMeeting({
            title: cleanTitle,
            course_name: cleanCourse,
            duration_seconds: recording.durationSeconds,
            audio_url: currentUpload.publicUrl,
            storage_path: currentUpload.storagePath,
            status: "transcribing",
            audio_source: input.source === "tab-mic" ? "tab_mic" : "microphone",
          });
          currentMeetingId = meeting.id;
          setMeetingId(meeting.id);
          onRefresh();
        } else {
          await updateMeeting(currentMeetingId, {
            status: "transcribing",
            transcript: "",
            summary: "",
            action_items: [],
          });
        }

        const collected: string[] = [];
        const total = recording.chunks.length;

        const handleChunkDone = (index: number, text: string) => {
          const clean = text.trim();
          if (clean) collected.push(`Bagian ${index + 1}\n${clean}`);
          const joined = collected.join("\n\n");
          if (currentMeetingId) {
            void updateMeeting(currentMeetingId, { transcript: joined }).catch(
              () => undefined,
            );
          }
          setProgress({
            stage: "transcribing",
            percent: 12 + Math.round(((index + 1) / total) * 50),
            message: `Potongan ${index + 1} dari ${total} selesai ditranskrip.`,
            chunkIndex: index,
            chunkTotal: total,
          });
        };

        setProgress({
          stage: "transcribing",
          percent: 12,
          message: `Mentranskrip bagian 1 dari ${total} via Gemini...`,
          chunkIndex: 0,
          chunkTotal: total,
        });

        const transcription = await transcribeChunks(recording.chunks, {
          onStart: (index) => {
            setProgress({
              stage: "transcribing",
              percent: 12 + Math.round((index / total) * 50),
              message: `Mentranskrip potongan audio ${index + 1} dari ${total} via Gemini...`,
              chunkIndex: index,
              chunkTotal: total,
            });
          },
          onDone: (index, _total, text) => handleChunkDone(index, text),
          onWaiting: (seconds, nextIndex) => {
            setProgress({
              stage: "transcribing",
              percent: 12 + Math.round((nextIndex / total) * 50),
              message: `Jeda ${seconds} detik untuk menghindari rate limit, lalu lanjut bagian ${nextIndex + 1}...`,
              chunkIndex: nextIndex,
              chunkTotal: total,
            });
          },
          onRetry: (message) => {
            toast(message, "warning");
          },
        });

        if (transcription.failedChunks.length) {
          setPartialWarning(true);
          toast(
            `Sebagian potongan gagal ditranskrip (bagian ${transcription.failedChunks
              .map((item) => item + 1)
              .join(", ")}). Ringkasan dibuat dari bagian yang berhasil.`,
            "warning",
          );
        }

        const fullTranscript = transcription.transcript;
        if (currentMeetingId) {
          await updateMeeting(currentMeetingId, {
            transcript: fullTranscript,
            status: "summarizing",
          });
        }

        setProgress({
          stage: "summarizing",
          percent: 68,
          message:
            "Menyusun Summary & Action Items via openrouter/free (Gemini sebagai cadangan)...",
        });

        const summary = await requestSummary(fullTranscript, (message) => {
          toast(message, "warning");
        });

        const actionItems = normalizeActionItems(summary.action_items);

        setProgress({
          stage: "saving",
          percent: 92,
          message: "Menyimpan catatan ke Supabase...",
        });

        if (currentMeetingId) {
          await updateMeeting(currentMeetingId, {
            summary: summary.summary,
            action_items: actionItems,
            transcript: fullTranscript,
            status: "completed",
          });
        }

        await deleteSession(recording.sessionId).catch(() => undefined);

        setProgress({
          stage: "done",
          percent: 100,
          message: "Selesai! Catatan kuliah siap dibuka.",
        });
        setPhase("done");
        onRefresh();
        toast("Rekaman selesai diproses dan tersimpan.", "success");
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Terjadi kesalahan yang tidak diketahui.";
        setErrorMessage(message);
        setPhase("error");
        if (currentMeetingId) {
          void updateMeeting(currentMeetingId, { status: "failed" }).catch(
            () => undefined,
          );
        }
        onRefresh();
        toast(message, "error");
      } finally {
        runningRef.current = false;
      }
    },
    [onRefresh, toast],
  );

  const stopAndProcess = async () => {
    if (runningRef.current) return;
    setPhase("processing");
    setProgress({
      stage: "uploading",
      percent: 2,
      message: "Menggabungkan seluruh potongan audio...",
    });
    try {
      const recording = await recorder.stop();
      setResult(recording);
      if (recording.silent) {
        // Let the user retake before spending time on a silent upload.
        setPhase("review");
        return;
      }
      await processRecording({
        recording,
        title,
        course,
        source,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Gagal menghentikan rekaman.";
      setErrorMessage(message);
      setPhase("error");
      toast(message, "error");
    }
  };

  const handleProcessAnyway = async () => {
    if (!result) return;
    await processRecording({
      recording: result,
      title,
      course,
      source,
    });
  };

  const handleRetake = () => {
    const sessionId = result?.sessionId;
    if (sessionId) {
      void deleteSession(sessionId).catch(() => undefined);
    }
    recorder.reset();
    setResult(null);
    setUploaded(null);
    setMeetingId(null);
    setPartialWarning(false);
    setErrorMessage(null);
    setProgress({ stage: "uploading", percent: 0, message: "Menyiapkan..." });
    setPhase("idle");
  };

  const retryPipeline = async () => {
    if (!result) return;
    await processRecording({
      recording: result,
      title,
      course,
      source,
      existingUpload: uploaded,
      existingMeetingId: meetingId,
    });
  };

  const handleRecover = async (session: RecordingSessionMeta) => {
    if (recovering) return;
    setRecovering(true);
    try {
      const chunks = await getSessionChunks(session.id, true);
      if (!chunks.length) {
        toast("Cadangan rekaman tidak ditemukan di IndexedDB.", "error");
        setRecoverable(null);
        return;
      }
      const blob = new Blob(chunks, { type: "audio/webm" });
      const estimatedDuration = Math.max(
        1,
        Math.round(session.totalBytes / APPROX_BYTES_PER_SECOND),
      );
      const recording: StopRecordingResult = {
        blob,
        chunks,
        durationSeconds: estimatedDuration,
        sessionId: session.id,
        silent: false,
      };
      const recoveredTitle = session.title || "Rekaman yang dipulihkan";
      const recoveredCourse = session.course || "Umum";
      setTitle(recoveredTitle);
      setCourse(recoveredCourse);
      setSource(session.source);
      setResult(recording);
      setRecoverable(null);
      toast("Cadangan ditemukan. Melanjutkan upload & transkripsi...", "info");
      await processRecording({
        recording,
        title: recoveredTitle,
        course: recoveredCourse,
        source: session.source,
      });
    } finally {
      setRecovering(false);
    }
  };

  const handleClose = () => {
    if (isLocked) {
      toast(
        "Proses AI masih berjalan. Biarkan tab ini terbuka sampai selesai.",
        "warning",
      );
      return;
    }
    if (phase === "recording") {
      setDiscardOpen(true);
      return;
    }
    if (phase === "error" && result && !uploaded) {
      // Keep the IndexedDB backup so it can be recovered later.
    } else if (phase === "review" && result && !uploaded) {
      // Keep the silent recording available for recovery after closing.
    } else if (result) {
      void deleteSession(result.sessionId).catch(() => undefined);
    }
    onClose();
  };

  const confirmDiscard = () => {
    recorder.cancel();
    const sessionId = result?.sessionId;
    if (sessionId) {
      void deleteSession(sessionId).catch(() => undefined);
    }
    setDiscardOpen(false);
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (discardOpen || isLocked) return;
      if (phase === "recording") {
        setDiscardOpen(true);
      } else {
        handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const downloadName = `${slugify(title || "rekaman-kuliah")}.webm`;
  const totalChunks = result?.chunks.length ?? recorder.chunkCount;

  const micTestHint =
    source === "tab-mic"
      ? recorder.isPreviewing
        ? recorder.silent
          ? "Belum ada audio tab/mikrofon. Putar audio di tab yang dibagikan dan pastikan 'Share tab audio' (atau 'Share system audio') dicentang."
          : "Audio tab + mikrofon terdeteksi. Bar mengikuti gabungan keduanya."
        : "Klik Tes Tab + Mic, lalu pilih tab dan centang “Share tab audio”, atau pilih Entire Screen + “Share system audio”."
      : loopbackSelected
        ? recorder.isPreviewing
          ? recorder.silent
            ? "Stereo Mix belum menangkap audio. Putar video/musik di laptop, cek volume speaker, dan pastikan perangkat ini aktif di Windows Sound → Recording."
            : "Stereo Mix menangkap audio laptop. Bar bergerak mengikuti suara speaker, bukan suara mikrofon Anda."
          : "Klik Tes Mikrofon lalu putar audio di laptop. Jika bar diam, aktifkan Stereo Mix di Windows Sound → Recording → Show Disabled Devices."
        : recorder.isPreviewing
          ? recorder.silent
            ? "Belum ada suara masuk. Bicara lebih dekat ke mikrofon, cek tombol mute, lalu pilih perangkat input lain jika bar tetap diam."
            : recorder.signal
              ? "Bicara seperti biasa. Bar yang bergerak menandakan suara Anda masuk ke rekaman."
              : "Mendengarkan… coba bicara untuk melihat level suara Anda."
          : "Klik Tes Mikrofon lalu bicara. Jika bar tidak bergerak, ganti perangkat input sebelum merekam.";

  return (
    <>
      <div
        className="no-print fixed inset-0 z-[100] flex items-end justify-center bg-black/70 p-0 backdrop-blur-[3px] sm:items-center sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recorder-title"
        onMouseDown={(event) => {
          if (
            event.target === event.currentTarget &&
            !isLocked &&
            phase !== "recording"
          ) {
            handleClose();
          }
        }}
      >
        <div className="animate-slide-up flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-xl border border-line bg-panel shadow-2xl shadow-black/60 sm:rounded-xl">
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="flex items-center gap-3">
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                  isRecording
                    ? "bg-rec/15 text-rec"
                    : phase === "done"
                      ? "bg-success/15 text-success"
                      : "bg-brand/12 text-brand"
                }`}
              >
                {isRecording ? (
                  <AudioLines className="h-4 w-4" />
                ) : phase === "done" ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : phase === "review" ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </div>
              <div>
                <h2
                  id="recorder-title"
                  className="text-[15px] font-semibold text-ink"
                >
                  {phase === "idle" && "New Recording"}
                  {phase === "recording" && "Sedang Merekam"}
                  {phase === "processing" && "Memproses Rekaman"}
                  {phase === "review" && "Periksa Rekaman"}
                  {phase === "done" && "Rekaman Selesai"}
                  {phase === "error" && "Proses Terhenti"}
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {phase === "idle" &&
                    "Rekam kuliah tatap muka atau audio tab Zoom/Meet."}
                  {phase === "recording" &&
                    `${source === "tab-mic" ? "Tab + Mic" : "Mikrofon"} · potongan tiap ${MINUTE_MS} menit · ${AUDIO_BITS_PER_SECOND / 1000} kbps`}
                  {phase === "processing" &&
                    "Audio sudah aman di Supabase; AI berjalan bertahap."}
                  {phase === "review" &&
                    "Tidak ada suara terdeteksi. Rekam ulang atau tetap proses."}
                  {phase === "done" &&
                    "Audio, transkrip, dan ringkasan sudah tersimpan."}
                  {phase === "error" &&
                    "Rekaman tetap tersimpan jika upload berhasil."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              disabled={isLocked}
              aria-label="Tutup"
              className="rounded-md p-1.5 text-ink-muted transition-colors hover:bg-elevated hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              title={
                isLocked ? "Tunggu proses AI selesai" : "Tutup panel rekaman"
              }
            >
              {isLocked ? (
                <Lock className="h-4 w-4" />
              ) : (
                <X className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-5">
            {phase === "idle" && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void startRecording();
                }}
                className="space-y-5"
              >
                {recoverable && (
                  <div className="flex flex-col gap-3 rounded-lg border border-warn/30 bg-warn/5 p-3 sm:flex-row sm:items-center">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-warn/15 text-warn">
                      <RotateCcw className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium text-ink">
                        Cadangan rekaman ditemukan
                      </p>
                      <p className="mt-0.5 truncate text-xs text-ink-secondary">
                        {recoverable.title || "Tanpa judul"} ·{" "}
                        {recoverable.chunkCount} potongan ·{" "}
                        {formatDate(new Date(recoverable.startedAt).toISOString())}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRecover(recoverable)}
                      disabled={recovering}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-warn px-3 py-1.5 text-xs font-medium text-[#191919] transition-colors hover:bg-[#e08a3d] disabled:opacity-60"
                    >
                      {recovering ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FolderOpen className="h-3.5 w-3.5" />
                      )}
                      Pulihkan
                    </button>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="recording-title"
                      className="mb-1.5 block text-xs font-medium text-ink-secondary"
                    >
                      Judul sesi <span className="text-rec">*</span>
                    </label>
                    <input
                      id="recording-title"
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      placeholder="cth. Big Data — MapReduce"
                      autoFocus
                      maxLength={140}
                      className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-brand/60 focus:ring-2 focus:ring-brand/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="recording-course"
                      className="mb-1.5 block text-xs font-medium text-ink-secondary"
                    >
                      Mata kuliah
                    </label>
                    <input
                      id="recording-course"
                      value={course}
                      onChange={(event) => setCourse(event.target.value)}
                      placeholder="cth. Big Data"
                      list="course-suggestions"
                      maxLength={80}
                      className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-brand/60 focus:ring-2 focus:ring-brand/20 focus:outline-none"
                    />
                    <datalist id="course-suggestions">
                      {courses.map((item) => (
                        <option key={item} value={item} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs font-medium text-ink-secondary">
                    Sumber audio
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => selectSource("mic")}
                      className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors duration-150 ${
                        source === "mic"
                          ? "border-brand/60 bg-brand/[0.07]"
                          : "border-line bg-canvas hover:bg-elevated"
                      }`}
                    >
                      <Mic
                        className={`mt-0.5 h-4 w-4 shrink-0 ${source === "mic" ? "text-brand" : "text-ink-muted"}`}
                      />
                      <span>
                        <span className="block text-[13px] font-medium text-ink">
                          Mic Only
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-muted">
                          Kuliah tatap muka, atau Stereo Mix untuk audio laptop.
                        </span>
                      </span>
                      {source === "mic" && (
                        <Check className="ml-auto h-4 w-4 shrink-0 text-brand" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => selectSource("tab-mic")}
                      className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors duration-150 ${
                        source === "tab-mic"
                          ? "border-brand/60 bg-brand/[0.07]"
                          : "border-line bg-canvas hover:bg-elevated"
                      }`}
                    >
                      <MonitorUp
                        className={`mt-0.5 h-4 w-4 shrink-0 ${source === "tab-mic" ? "text-brand" : "text-ink-muted"}`}
                      />
                      <span>
                        <span className="block text-[13px] font-medium text-ink">
                          Browser Tab + Mic
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-ink-muted">
                          Kuliah online/audio laptop. Centang “Share tab audio”
                          atau “Share system audio”.
                        </span>
                      </span>
                      {source === "tab-mic" && (
                        <Check className="ml-auto h-4 w-4 shrink-0 text-brand" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-line bg-canvas p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[12.5px] font-medium text-ink">
                      <Sparkles className="h-3.5 w-3.5 text-brand" />
                      Mesin Transkripsi
                    </div>
                    <span className="inline-flex items-center rounded-full border border-success/30 bg-success/10 px-1.5 py-0.5 text-[10px] text-success">
                      Gemini · gratis
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
                    Audio ditranskrip oleh{" "}
                    <span className="text-ink-secondary">
                      gemini-3.5-transcribe
                    </span>
                    . Ringkasan dan action items dibuat oleh{" "}
                    <span className="text-ink-secondary">openrouter/free</span>,
                    dengan Gemini 3.6 Flash sebagai cadangan bila OpenRouter
                    sedang sibuk.
                  </p>
                </div>

                <div className="rounded-lg border border-line bg-canvas p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[12.5px] font-medium text-ink">
                      <Mic className="h-3.5 w-3.5 text-brand" />
                      {source === "tab-mic" ? "Tes Tab + Mic" : "Tes Mikrofon"}
                      {recorder.isPreviewing && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] ${
                            recorder.silent
                              ? "border-warn/30 bg-warn/10 text-warn"
                              : recorder.signal
                                ? "border-success/30 bg-success/10 text-success"
                                : "border-line bg-panel text-ink-muted"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              recorder.silent
                                ? "bg-warn"
                                : recorder.signal
                                  ? "bg-success"
                                  : "bg-ink-muted"
                            }`}
                          />
                          {recorder.silent
                            ? "Tidak ada suara"
                            : recorder.signal
                              ? "Suara terdeteksi"
                              : "Mendengarkan…"}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleTestMic()}
                      disabled={
                        recorder.status === "requesting" && !recorder.isPreviewing
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 py-1.5 text-[11.5px] text-ink transition-colors hover:bg-elevated disabled:opacity-50"
                    >
                      {recorder.status === "requesting" &&
                      !recorder.isPreviewing ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : recorder.isPreviewing ? (
                        <Square className="h-3 w-3 fill-current" />
                      ) : (
                        <Play className="h-3 w-3 fill-current" />
                      )}
                      {recorder.isPreviewing
                        ? "Hentikan Tes"
                        : source === "tab-mic"
                          ? "Tes Tab + Mic"
                          : "Tes Mikrofon"}
                    </button>
                  </div>

                  <div className="mt-2.5 flex items-center gap-2">
                    <select
                      value={deviceId}
                      onChange={(event) => handleDeviceChange(event.target.value)}
                      aria-label="Perangkat input mikrofon"
                      className="min-w-0 flex-1 truncate rounded-md border border-line bg-panel px-2 py-1.5 text-[11.5px] text-ink-secondary focus:border-brand/60 focus:ring-2 focus:ring-brand/20 focus:outline-none"
                    >
                      <option value="default">Mikrofon default sistem</option>
                      {recorder.inputDevices.map((device, index) => (
                        <option
                          key={device.deviceId || `mic-${index}`}
                          value={device.deviceId}
                        >
                          {device.label || `Mikrofon ${index + 1}`}
                        </option>
                      ))}
                    </select>
                    <span className="shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">
                      {Math.round(recorder.peak * 100)}%
                    </span>
                  </div>

                  {source === "mic" && !loopbackSelected && (
                    <p className="mt-1.5 text-[10px] leading-relaxed text-ink-muted">
                      Ingin merekam suara laptop? Aktifkan Stereo Mix di Windows,
                      atau gunakan mode Browser Tab + Mic.
                    </p>
                  )}

                  <LevelMeter
                    levels={recorder.levels}
                    active={recorder.isPreviewing}
                    tone={recorder.silent ? "warn" : "record"}
                    className="mt-3 h-9"
                  />

                  <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
                    {micTestHint}
                  </p>

                  {loopbackSelected && (
                    <div className="mt-2 rounded-md border border-brand/25 bg-brand/5 px-2.5 py-2 text-[11px] leading-relaxed text-ink-secondary">
                      <p className="font-medium text-brand">
                        Stereo Mix / loopback terdeteksi
                      </p>
                      <p className="mt-0.5">
                        {source === "tab-mic" ? (
                          <>
                            Stereo Mix sudah menangkap seluruh audio sistem.
                            Menambahkan audio tab dapat membuat suara dobel; pilih
                            mikrofon fisik untuk mode{" "}
                            <span className="text-ink">Browser Tab + Mic</span>.
                          </>
                        ) : (
                          <>
                            Perangkat ini menangkap suara speaker laptop, bukan
                            suara mikrofon Anda. Aktifkan Stereo Mix di Windows{" "}
                            <span className="text-ink-secondary">
                              Sound → Recording → Show Disabled Devices
                            </span>
                            . Untuk suara Anda + audio laptop sekaligus, gunakan
                            mode{" "}
                            <span className="text-ink">Browser Tab + Mic</span>.
                          </>
                        )}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-start gap-2.5 rounded-lg border border-line bg-canvas p-3 text-[11.5px] leading-relaxed text-ink-muted">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  <p>
                    Audio disimpan sementara di IndexedDB setiap potongan{" "}
                    <span className="font-mono text-ink-secondary">
                      {MINUTE_MS} menit
                    </span>{" "}
                    (~{AUDIO_BITS_PER_SECOND / 1000} kbps). Saat berhenti, audio
                    diunggah langsung dari browser ke Supabase Storage — melewati
                    batas 4.5 MB Vercel.
                  </p>
                </div>

                {recorder.error && (
                  <div className="flex items-start gap-2 rounded-md border border-rec/30 bg-rec/5 p-3 text-xs text-[#f3c3c3]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rec" />
                    {recorder.error}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
                  <button
                    type="button"
                    onClick={handleClose}
                    className="rounded-md border border-line px-3 py-2 text-sm text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={recorder.status === "requesting"}
                    className="inline-flex items-center gap-2 rounded-md bg-rec px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#d94b4b] disabled:opacity-60"
                  >
                    {recorder.status === "requesting" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Mic className="h-4 w-4" />
                    )}
                    {recorder.status === "requesting"
                      ? "Meminta izin..."
                      : "Mulai Rekam"}
                  </button>
                </div>
              </form>
            )}

            {phase === "recording" && (
              <div className="space-y-5">
                <div className="rounded-xl border border-line bg-canvas px-4 py-6">
                  <div className="flex items-center justify-center gap-3">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        recorder.isPaused ? "bg-warn" : "animate-pulse bg-rec"
                      }`}
                    />
                    <span className="font-mono text-[10px] font-medium tracking-[0.25em] text-ink-secondary uppercase">
                      {recorder.isPaused ? "Paused" : "Recording"}
                    </span>
                  </div>
                  <p className="mt-3 text-center font-mono text-5xl font-medium tracking-tight text-ink tabular-nums sm:text-6xl">
                    {formatDuration(recorder.elapsed)}
                  </p>

                  <LevelMeter
                    levels={recorder.levels}
                    active={!recorder.isPaused}
                    tone={recorder.silent ? "warn" : "record"}
                    className="mt-6 h-16"
                  />

                  <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px]">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          recorder.isPaused
                            ? "bg-warn"
                            : recorder.silent
                              ? "bg-warn"
                              : recorder.signal
                                ? "bg-success"
                                : "bg-ink-muted"
                        }`}
                      />
                      <span
                        className={
                          recorder.isPaused
                            ? "text-ink-muted"
                            : recorder.silent
                              ? "text-warn"
                              : recorder.signal
                                ? "text-success"
                                : "text-ink-muted"
                        }
                      >
                        {recorder.isPaused
                          ? "Dijeda"
                          : recorder.silent
                            ? "Tidak ada suara terdeteksi"
                            : recorder.signal
                              ? "Suara terdeteksi"
                              : "Menunggu suara…"}
                      </span>
                    </span>
                    <span className="text-ink-muted">·</span>
                    <span className="font-mono text-ink-muted tabular-nums">
                      Level {Math.round(recorder.peak * 100)}%
                    </span>
                    <span className="text-ink-muted">·</span>
                    <span className="text-ink-muted">
                      {source === "tab-mic" ? "Tab + Mikrofon" : "Mikrofon"} ·{" "}
                      {AUDIO_BITS_PER_SECOND / 1000} kbps
                    </span>
                  </div>

                  {recorder.silent && !recorder.isPaused && (
                    <div className="mx-auto mt-4 max-w-md rounded-md border border-warn/30 bg-warn/5 p-3 text-left text-[11px] leading-relaxed">
                      <p className="flex items-center gap-1.5 font-medium text-[#f3d4b8]">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warn" />
                        Tidak ada suara masuk selama 5 detik
                      </p>
                      <p className="mt-1 text-ink-secondary">
                        Periksa mikrofon yang dipilih, tombol mute di headphone
                        atau Windows, dan pastikan aplikasi lain (Zoom/Meet)
                        tidak sedang memakai mikrofon. Hentikan rekaman untuk
                        mengganti perangkat lewat Tes Mikrofon.
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-panel px-3 py-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-ink-muted">
                    <HardDrive className="h-3.5 w-3.5 text-success" />
                    Auto-saved to browser storage
                    <span className="text-ink-secondary">
                      {recorder.chunkCount > 0
                        ? `(Chunk #${recorder.chunkCount})`
                        : "(menunggu potongan pertama)"}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-ink-muted">
                    <AudioLines className="h-3.5 w-3.5" />
                    {recorder.chunkCount} potongan · dipecah tiap {MINUTE_MS} menit
                  </span>
                </div>

                {recorder.streamEnded && (
                  <div className="flex items-start gap-2 rounded-md border border-warn/30 bg-warn/5 p-3 text-[11.5px] text-[#f3d4b8]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
                    Audio tab berhenti dibagikan. Rekaman masih berjalan melalui
                    mikrofon; Anda dapat menghentikan rekaman kapan saja.
                  </div>
                )}

                {recorder.error && (
                  <div className="flex items-start gap-2 rounded-md border border-rec/30 bg-rec/5 p-3 text-xs text-[#f3c3c3]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rec" />
                    {recorder.error}
                  </div>
                )}

                <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    onClick={() => setDiscardOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs text-ink-muted transition-colors hover:bg-elevated hover:text-rec"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Batalkan rekaman
                  </button>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={recorder.isPaused ? recorder.resume : recorder.pause}
                      className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-2 text-sm text-ink transition-colors hover:bg-elevated"
                    >
                      {recorder.isPaused ? (
                        <Play className="h-4 w-4" />
                      ) : (
                        <Pause className="h-4 w-4" />
                      )}
                      {recorder.isPaused ? "Lanjut" : "Pause"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void stopAndProcess()}
                      disabled={recorder.status === "stopping"}
                      className="inline-flex items-center gap-2 rounded-md bg-rec px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#d94b4b] disabled:opacity-60"
                    >
                      {recorder.status === "stopping" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Square className="h-3.5 w-3.5 fill-current" />
                      )}
                      Stop & Process
                    </button>
                  </div>
                </div>
              </div>
            )}

            {phase === "review" && result && (
              <div className="space-y-5">
                <div className="flex flex-col items-center py-2 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-warn/15 text-warn">
                    <AlertTriangle className="h-6 w-6" />
                  </div>
                  <h3 className="mt-3 text-base font-semibold text-ink">
                    Tidak ada suara terdeteksi
                  </h3>
                  <p className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-secondary">
                    Rekaman {formatDuration(result.durationSeconds)} tersimpan,
                    tetapi level suaranya hampir nol. Kemungkinan mikrofon yang
                    dipakai hening, mute, atau sedang dipakai aplikasi lain.
                  </p>
                  <p className="mt-2 font-mono text-[11px] text-ink-muted">
                    {result.chunks.length} potongan ·{" "}
                    {formatDuration(result.durationSeconds)}
                  </p>
                </div>

                <div className="rounded-md border border-line bg-canvas p-3 text-[11.5px] leading-relaxed text-ink-secondary">
                  <p className="font-medium text-ink">Yang bisa dicek:</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink-muted">
                    <li>Pilih perangkat input yang benar di bagian Tes Mikrofon.</li>
                    <li>Cek tombol mute fisik di headphone/laptop dan mute Windows.</li>
                    <li>Tutup aplikasi lain yang memakai mikrofon (Zoom/Meet/Discord).</li>
                  </ul>
                </div>

                <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={handleRetake}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-line px-3 py-2 text-sm text-ink transition-colors hover:bg-elevated"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Rekam Ulang
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleProcessAnyway()}
                    className="inline-flex items-center justify-center gap-2 rounded-md bg-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1c72c7]"
                  >
                    Tetap Proses
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {phase === "processing" && (
              <div className="space-y-5">
                <div>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <p
                      className="text-[13px] font-medium text-ink"
                      aria-live="polite"
                    >
                      {progress.message}
                    </p>
                    <span className="font-mono text-xs text-ink-secondary">
                      {progress.percent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-elevated">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-brand to-[#55a7f0] transition-[width] duration-500 ease-out"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {STAGES.map((stage, index) => {
                    const state =
                      index < stageIndex
                        ? "done"
                        : index === stageIndex
                          ? "active"
                          : "pending";
                    const Icon = stage.icon;
                    return (
                      <div
                        key={stage.key}
                        className={`flex items-center gap-2.5 rounded-md border px-3 py-2 text-xs ${
                          state === "active"
                            ? "border-brand/30 bg-brand/5 text-ink"
                            : state === "done"
                              ? "border-line bg-panel text-ink-secondary"
                              : "border-line bg-panel text-ink-muted"
                        }`}
                      >
                        {state === "done" ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                        ) : state === "active" ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-brand" />
                        ) : (
                          <Circle className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                        )}
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{stage.label}</span>
                        {stage.key === "transcribing" &&
                          progress.chunkTotal && (
                            <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-muted">
                              {Math.min(
                                (progress.chunkIndex ?? 0) + 1,
                                progress.chunkTotal,
                              )}
                              /{progress.chunkTotal}
                            </span>
                          )}
                      </div>
                    );
                  })}
                </div>

                {uploaded && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 rounded-md border border-success/25 bg-success/5 px-3 py-2 text-[11.5px] text-[#bfe8cf]">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                      Audio sudah di Supabase Storage — unduh sekarang tanpa
                      menunggu AI selesai.
                    </div>
                    <AudioPlayer
                      key={uploaded.publicUrl}
                      src={uploaded.publicUrl}
                      title={`${title} · audio asli`}
                      fallbackDuration={result?.durationSeconds ?? 0}
                      downloadFilename={downloadName}
                    />
                  </div>
                )}

                {!uploaded && (
                  <div className="flex items-center gap-3 rounded-lg border border-line bg-canvas p-4">
                    <Loader2 className="h-4 w-4 animate-spin text-brand" />
                    <p className="text-xs text-ink-secondary">
                      Menggabungkan {totalChunks} potongan audio lalu mengunggah
                      ke bucket <span className="font-mono">recordings</span>...
                    </p>
                  </div>
                )}

                <div className="flex items-start gap-2 rounded-md border border-warn/20 bg-warn/5 p-3 text-[11.5px] leading-relaxed text-[#f3d4b8]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
                  Jangan tutup tab ini sampai proses selesai. Audio dikirim ke
                  Gemini per potongan; aplikasi akan mencoba ulang otomatis bila
                  kena rate limit.
                </div>
              </div>
            )}

            {phase === "done" && (
              <div className="space-y-5">
                <div className="flex flex-col items-center py-2 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-success/15 text-success">
                    <CheckCircle2 className="h-6 w-6" />
                  </div>
                  <h3 className="mt-3 text-lg font-semibold text-ink">
                    {title}
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs text-ink-secondary">
                    <span>{course || "Umum"}</span>
                    <span className="text-ink-muted">·</span>
                    <span className="font-mono">
                      {formatDuration(result?.durationSeconds ?? recorder.elapsed)}
                    </span>
                    <span className="text-ink-muted">·</span>
                    <span>{totalChunks} potongan</span>
                    {meetingId && <StatusBadge status="completed" />}
                  </div>
                  {partialWarning && (
                    <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-warn">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Sebagian potongan gagal ditranskrip.
                    </p>
                  )}
                </div>

                {uploaded && (
                  <AudioPlayer
                    key={uploaded.publicUrl}
                    src={uploaded.publicUrl}
                    title={`${title} · audio asli`}
                    fallbackDuration={result?.durationSeconds ?? 0}
                    downloadFilename={downloadName}
                  />
                )}

                <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={handleClose}
                    className="rounded-md border border-line px-3 py-2 text-sm text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
                  >
                    Tutup
                  </button>
                  <a
                    href={uploaded ? downloadUrl(uploaded.publicUrl, downloadName) : "#"}
                    download
                    className={`inline-flex items-center justify-center gap-2 rounded-md border border-line px-3 py-2 text-sm transition-colors hover:bg-elevated ${
                      uploaded ? "text-ink" : "pointer-events-none opacity-40"
                    }`}
                  >
                    <Download className="h-4 w-4" />
                    Download Audio
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      if (meetingId) onOpenMeeting(meetingId);
                    }}
                    disabled={!meetingId}
                    className="inline-flex items-center justify-center gap-2 rounded-md bg-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1c72c7] disabled:opacity-50"
                  >
                    Buka Catatan
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {phase === "error" && (
              <div className="space-y-5">
                <div className="flex flex-col items-center py-2 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-rec/15 text-rec">
                    <AlertTriangle className="h-6 w-6" />
                  </div>
                  <h3 className="mt-3 text-base font-semibold text-ink">
                    Proses belum selesai
                  </h3>
                  <p className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-secondary">
                    {errorMessage || "Terjadi kesalahan saat memproses rekaman."}
                  </p>
                  <p className="mt-2 text-[11px] text-ink-muted">
                    {uploaded
                      ? "Audio aman di Supabase. Anda bisa mencoba lagi tanpa merekam ulang."
                      : "Audio masih tersimpan sebagai cadangan di browser. Jangan hapus data situs sebelum mencoba lagi."}
                  </p>
                </div>

                {uploaded && (
                  <AudioPlayer
                    key={uploaded.publicUrl}
                    src={uploaded.publicUrl}
                    title={`${title} · audio asli`}
                    fallbackDuration={result?.durationSeconds ?? 0}
                    downloadFilename={downloadName}
                  />
                )}

                <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={handleClose}
                    className="rounded-md border border-line px-3 py-2 text-sm text-ink-secondary transition-colors hover:bg-elevated hover:text-ink"
                  >
                    Tutup
                  </button>
                  {meetingId && (
                    <button
                      type="button"
                      onClick={() => onOpenMeeting(meetingId)}
                      className="inline-flex items-center justify-center gap-2 rounded-md border border-line px-3 py-2 text-sm text-ink transition-colors hover:bg-elevated"
                    >
                      Buka Catatan
                    </button>
                  )}
                  {result && (
                    <button
                      type="button"
                      onClick={() => void retryPipeline()}
                      className="inline-flex items-center justify-center gap-2 rounded-md bg-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1c72c7]"
                    >
                      <RotateCcw className="h-4 w-4" />
                      Coba Lagi
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={discardOpen}
        title="Batalkan rekaman ini?"
        description="Seluruh audio yang sedang direkam dan cadangan di IndexedDB akan dihapus. Tindakan ini tidak dapat dibatalkan."
        confirmLabel="Ya, batalkan"
        onConfirm={confirmDiscard}
        onCancel={() => setDiscardOpen(false)}
      />
    </>
  );
}
