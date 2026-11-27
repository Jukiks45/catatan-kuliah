"use client";

import { useEffect, useRef, useState } from "react";
import {
  Download,
  Gauge,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
} from "lucide-react";
import { downloadUrl, formatDuration } from "@/lib/constants";
import { useToast } from "./ToastProvider";

interface AudioPlayerProps {
  src: string;
  title?: string;
  fallbackDuration?: number;
  downloadFilename?: string;
  className?: string;
}

const SPEEDS = [1, 1.25, 1.5] as const;

export function AudioPlayer({
  src,
  title = "Audio rekaman",
  fallbackDuration = 0,
  downloadFilename,
  className = "",
}: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(fallbackDuration);
  const [rate, setRate] = useState<number>(1);
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = rate;
  }, [rate]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (audio.paused) {
      setLoading(true);
      try {
        await audio.play();
      } catch {
        toast("Audio tidak dapat diputar. Coba unduh filenya.", "error");
      } finally {
        setLoading(false);
      }
    } else {
      audio.pause();
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (event.code === "Space" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        void togglePlay();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const seekBy = (seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const next = Math.min(
      effectiveDuration,
      Math.max(0, audio.currentTime + seconds),
    );
    audio.currentTime = next;
    setCurrent(next);
  };

  const effectiveDuration =
    Number.isFinite(duration) && duration > 0 ? duration : fallbackDuration;

  const progress =
    effectiveDuration > 0 ? Math.min(100, (current / effectiveDuration) * 100) : 0;

  return (
    <div
      className={`rounded-lg border border-line bg-panel p-3 sm:p-4 ${className}`}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
            setDuration(audio.duration);
          }
        }}
        onDurationChange={() => {
          const audio = audioRef.current;
          if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
            setDuration(audio.duration);
          }
        }}
        onTimeUpdate={() => setCurrent(audioRef.current?.currentTime ?? 0)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onError={() =>
          toast("File audio gagal dimuat dari Supabase Storage.", "error")
        }
      />

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void togglePlay()}
          disabled={!src || loading}
          aria-label={playing ? "Jeda audio" : "Putar audio"}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-white transition-transform duration-150 hover:scale-105 hover:bg-[#1c72c7] disabled:opacity-40"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : playing ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          )}
        </button>

        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="truncate text-[13px] font-medium text-ink-secondary">
              {title}
            </p>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => seekBy(-15)}
                className="rounded p-1 text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
                aria-label="Mundur 15 detik"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => seekBy(15)}
                className="rounded p-1 text-ink-muted transition-colors hover:bg-elevated hover:text-ink"
                aria-label="Maju 15 detik"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <input
            className="audio-seek w-full"
            type="range"
            min={0}
            max={Math.max(1, effectiveDuration)}
            step={0.1}
            value={Math.min(current, effectiveDuration || 1)}
            style={
              {
                "--seek-progress": `${progress}%`,
              } as React.CSSProperties
            }
            onChange={(event) => {
              const value = Number(event.target.value);
              setCurrent(value);
              if (audioRef.current) audioRef.current.currentTime = value;
            }}
            aria-label="Posisi audio"
          />

          <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-ink-muted">
            <span>{formatDuration(Math.floor(current))}</span>
            <span>{formatDuration(Math.floor(effectiveDuration))}</span>
          </div>
        </div>

        <div className="hidden items-center gap-1 rounded-md border border-line bg-canvas p-0.5 sm:flex">
          <Gauge className="ml-1 h-3 w-3 text-ink-muted" />
          {SPEEDS.map((speed) => (
            <button
              key={speed}
              type="button"
              onClick={() => setRate(speed)}
              className={`rounded px-1.5 py-1 font-mono text-[10px] transition-colors duration-150 ${
                rate === speed
                  ? "bg-elevated text-ink"
                  : "text-ink-muted hover:text-ink-secondary"
              }`}
              aria-pressed={rate === speed}
            >
              {speed}x
            </button>
          ))}
        </div>

        <a
          href={downloadUrl(src, downloadFilename)}
          download
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-success px-2.5 py-2 text-xs font-medium text-white transition-colors duration-150 hover:bg-[#219a55] sm:px-3"
          title="Download Audio"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Download Audio</span>
          <span className="sm:hidden">Unduh</span>
        </a>
      </div>

      <div className="mt-2 flex items-center justify-between sm:hidden">
        <div className="flex items-center gap-1 rounded-md border border-line bg-canvas p-0.5">
          {SPEEDS.map((speed) => (
            <button
              key={speed}
              type="button"
              onClick={() => setRate(speed)}
              className={`rounded px-2 py-1 font-mono text-[10px] transition-colors ${
                rate === speed
                  ? "bg-elevated text-ink"
                  : "text-ink-muted hover:text-ink-secondary"
              }`}
            >
              {speed}x
            </button>
          ))}
        </div>
        <span className="font-mono text-[10px] text-ink-muted">
          Space: play/pause
        </span>
      </div>
    </div>
  );
}
