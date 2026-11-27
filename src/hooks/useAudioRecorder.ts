"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { deviceLabelFor, isLoopbackLabel } from "@/lib/audio";
import {
  AUDIO_BITS_PER_SECOND,
  CHUNK_TIMESLICE_MS,
} from "@/lib/constants";
import {
  getSessionChunks,
  saveChunk,
  saveSession,
  updateSessionProgress,
} from "@/lib/idb";
import type { RecordingSource } from "@/lib/types";

export type RecorderStatus =
  | "idle"
  | "requesting"
  | "previewing"
  | "recording"
  | "paused"
  | "stopping";

export interface StartRecordingOptions {
  sessionId: string;
  title: string;
  course: string;
  source: RecordingSource;
  deviceId?: string;
}

export interface StopRecordingResult {
  blob: Blob;
  chunks: Blob[];
  durationSeconds: number;
  sessionId: string;
  /** True when no input above the noise floor was detected the whole session. */
  silent: boolean;
}

const BAR_COUNT = 20;
/** A recording is flagged as silent after this long without input. */
const SILENCE_ALERT_MS = 5000;
/** Peak amplitude (0..1) below this counts as background silence. */
const SOUND_PEAK_THRESHOLD = 0.012;

function emptyLevels() {
  return Array.from({ length: BAR_COUNT }, () => 0.05);
}

function micConstraints(
  deviceId?: string,
  loopback = false,
): MediaTrackConstraints {
  const device = deviceId ? { deviceId: { exact: deviceId } } : {};
  if (loopback) {
    // Stereo Mix already contains the final system mix. Echo cancellation can
    // cancel it against the speaker reference, while noise suppression/AGC can
    // pump or gate music and video audio.
    return {
      ...device,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
    };
  }
  return {
    ...device,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
}

async function openDisplayAudioStream(): Promise<MediaStream> {
  let displayStream: MediaStream;
  try {
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      // Tab/system audio is already a clean mix; keep Chrome from applying
      // echo cancellation to it.
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  } catch (displayError) {
    throw new Error(
      displayError instanceof Error &&
        displayError.name === "NotAllowedError"
        ? "Izin berbagi tab/sistem dibatalkan. Pilih tab lalu centang 'Share tab audio', atau pilih Entire Screen lalu centang 'Share system audio'."
        : "Tidak dapat menangkap audio tab/sistem. Pastikan Anda memilih tab/screen dan mencentang opsi berbagi audio.",
    );
  }

  if (!displayStream.getAudioTracks().length) {
    displayStream.getTracks().forEach((track) => track.stop());
    throw new Error(
      "Audio tab/sistem tidak terdeteksi. Saat dialog share: untuk tab centang 'Share tab audio'; untuk Entire Screen centang 'Share system audio' (Chrome/Edge di Windows).",
    );
  }

  return displayStream;
}

function micErrorMessage(error: unknown): string {
  const name =
    error && typeof error === "object" && "name" in error
      ? String((error as { name?: unknown }).name)
      : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Izin mikrofon ditolak. Klik ikon mikrofon di address bar, pilih “Allow”, lalu coba lagi.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "Tidak ada mikrofon yang terdeteksi. Sambungkan mikrofon lalu coba lagi.";
    case "NotReadableError":
    case "TrackStartError":
      return "Mikrofon tidak dapat dibuka. Kemungkinan sedang dipakai aplikasi lain (Zoom/Meet/Discord) atau dinonaktifkan di Windows.";
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return "Perangkat mikrofon yang dipilih tidak tersedia. Pilih perangkat input lain pada menu Tes Mikrofon.";
    default:
      return error instanceof Error
        ? error.message
        : "Tidak dapat mengakses mikrofon.";
  }
}

export function useAudioRecorder() {
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>(emptyLevels);
  const [peak, setPeak] = useState(0);
  const [silent, setSilent] = useState(false);
  const [signal, setSignal] = useState(false);
  const [chunkCount, setChunkCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [streamEnded, setStreamEnded] = useState(false);
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);

  const inputDevicesRef = useRef<MediaDeviceInfo[]>([]);
  const statusRef = useRef<RecorderStatus>("idle");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const sessionIdRef = useRef<string>("");
  const startedAtRef = useRef(0);
  const pausedAccumRef = useRef(0);
  const pauseStartedAtRef = useRef<number | null>(null);
  const pendingWritesRef = useRef<Promise<void>[]>([]);
  const stopResolveRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const meterRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const smoothLevelsRef = useRef<number[]>(emptyLevels());
  const peakRef = useRef(0);
  const lastSoundAtRef = useRef(0);
  const hadSoundRef = useRef(false);
  const previewTokenRef = useRef(0);

  const updateStatus = useCallback((next: RecorderStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const clearTimers = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (meterRef.current) {
      clearInterval(meterRef.current);
      meterRef.current = null;
    }
  }, []);

  const cleanupMedia = useCallback(() => {
    clearTimers();
    streamsRef.current.forEach((stream) => {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
    });
    streamsRef.current = [];

    const context = audioContextRef.current;
    audioContextRef.current = null;
    analyserRef.current = null;
    if (context && context.state !== "closed") {
      void context.close().catch(() => undefined);
    }
  }, [clearTimers]);

  const startMeter = useCallback(() => {
    if (meterRef.current) clearInterval(meterRef.current);
    meterRef.current = setInterval(() => {
      const analyser = analyserRef.current;
      if (!analyser) return;

      // Frequency bars for the spectrum animation.
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(freqData);
      const step = Math.max(1, Math.floor(freqData.length / BAR_COUNT));
      const previous = smoothLevelsRef.current;
      const next = Array.from({ length: BAR_COUNT }, (_, bar) => {
        let sum = 0;
        for (let offset = 0; offset < step; offset += 1) {
          sum += freqData[bar * step + offset] ?? 0;
        }
        const average = sum / step / 255;
        const boosted = Math.min(1, Math.pow(average, 0.7) * 1.35);
        return previous[bar] * 0.55 + boosted * 0.45;
      });
      smoothLevelsRef.current = next;
      setLevels(next);

      // Time-domain peak for silence detection and the numeric level readout.
      const timeData = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(timeData);
      let maxPeak = 0;
      for (let i = 0; i < timeData.length; i += 1) {
        const amplitude = Math.abs(timeData[i] - 128) / 128;
        if (amplitude > maxPeak) maxPeak = amplitude;
      }
      peakRef.current = peakRef.current * 0.4 + maxPeak * 0.6;
      setPeak(Math.min(1, peakRef.current));

      const now = Date.now();
      if (maxPeak > SOUND_PEAK_THRESHOLD) {
        lastSoundAtRef.current = now;
        hadSoundRef.current = true;
        setSilent((current) => (current ? false : current));
      } else if (
        (statusRef.current === "recording" ||
          statusRef.current === "previewing") &&
        now - lastSoundAtRef.current > SILENCE_ALERT_MS
      ) {
        setSilent((current) => (current ? current : true));
      }
      const live = now - lastSoundAtRef.current < 1200;
      setSignal((current) => (current === live ? current : live));
    }, 90);
  }, []);

  const startTimer = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      if (statusRef.current !== "recording") return;
      const elapsedMs =
        Date.now() - startedAtRef.current - pausedAccumRef.current;
      setElapsed(Math.max(0, Math.floor(elapsedMs / 1000)));
    }, 500);
  }, []);

  const refreshDevices = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices) return;
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (device) => device.kind === "audioinput",
      );
      inputDevicesRef.current = devices;
      setInputDevices(devices);
    } catch {
      // Enumeration is optional; permission may still be pending.
    }
  }, []);

  /**
   * Opens the selected input. Loopback devices (Stereo Mix, VB-Cable, etc.)
   * bypass the mic DSP chain so Chrome does not cancel the system audio we are
   * trying to record. Device labels are hidden until microphone permission is
   * granted, so we may need to re-open once the track label reveals a loopback
   * device.
   */
  const openMicStream = useCallback(
    async (deviceId?: string) => {
      const knownLabel = deviceLabelFor(inputDevicesRef.current, deviceId);
      const loopback = isLoopbackLabel(knownLabel);
      let stream = await navigator.mediaDevices.getUserMedia({
        audio: micConstraints(deviceId, loopback),
        video: false,
      });

      if (!loopback) {
        const actualLabel = stream.getAudioTracks()[0]?.label ?? "";
        if (isLoopbackLabel(actualLabel)) {
          stream.getTracks().forEach((track) => track.stop());
          stream = await navigator.mediaDevices.getUserMedia({
            audio: micConstraints(deviceId, true),
            video: false,
          });
        }
      }

      return stream;
    },
    [],
  );

  /**
   * Opens the selected source (microphone, or mic + tab/system audio) without
   * recording and drives the level meter so the user can verify their setup
   * before starting a real recording.
   */
  const startPreview = useCallback(
    async (deviceId?: string, source: RecordingSource = "mic") => {
      if (
        statusRef.current === "recording" ||
        statusRef.current === "paused" ||
        statusRef.current === "stopping"
      ) {
        return;
      }
      const token = previewTokenRef.current + 1;
      previewTokenRef.current = token;
      cleanupMedia();
      setError(null);
      setStreamEnded(false);
      setLevels(emptyLevels());
      smoothLevelsRef.current = emptyLevels();
      peakRef.current = 0;
      setPeak(0);
      setSilent(false);
      setSignal(false);
      updateStatus("requesting");

      try {
        // Request tab/system audio first: getDisplayMedia needs the click's
        // transient activation, which may expire while the mic permission
        // prompt is open.
        let displayStream: MediaStream | null = null;
        if (source === "tab-mic") {
          try {
            displayStream = await openDisplayAudioStream();
          } catch (displayError) {
            cleanupMedia();
            if (token !== previewTokenRef.current) return;
            updateStatus("idle");
            setError(
              displayError instanceof Error
                ? displayError.message
                : "Tidak dapat menangkap audio tab/sistem.",
            );
            return;
          }
          if (token !== previewTokenRef.current) {
            displayStream.getTracks().forEach((track) => track.stop());
            return;
          }
          streamsRef.current.push(displayStream);

          const videoTrack = displayStream.getVideoTracks()[0];
          if (videoTrack) {
            videoTrack.addEventListener("ended", () => {
              if (statusRef.current === "previewing") setStreamEnded(true);
            });
          }
        }

        const micStream = await openMicStream(deviceId);
        if (token !== previewTokenRef.current) {
          micStream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamsRef.current.push(micStream);

        const context = new AudioContext();
        audioContextRef.current = context;
        if (context.state !== "running") {
          await context.resume().catch(() => undefined);
        }
        if (context.state !== "running") {
          throw new Error(
            "Browser memblokir pemrosesan audio. Muat ulang halaman lalu coba Tes Audio lagi.",
          );
        }
        if (token !== previewTokenRef.current) return;

        const micSource = context.createMediaStreamSource(micStream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.75;

        micSource.connect(analyser);
        if (displayStream) {
          const tabSource = context.createMediaStreamSource(displayStream);
          tabSource.connect(analyser);
        }

        // Pull the graph through a silent gain so the analyser keeps updating.
        const keepAlive = context.createGain();
        keepAlive.gain.value = 0;
        analyser.connect(keepAlive);
        keepAlive.connect(context.destination);
        analyserRef.current = analyser;

        lastSoundAtRef.current = Date.now();
        updateStatus("previewing");
        startMeter();
        await refreshDevices();
      } catch (previewError) {
        cleanupMedia();
        if (token !== previewTokenRef.current) return;
        updateStatus("idle");
        setError(micErrorMessage(previewError));
      }
    },
    [cleanupMedia, openMicStream, refreshDevices, startMeter, updateStatus],
  );

  const stopPreview = useCallback(() => {
    previewTokenRef.current += 1;
    if (
      statusRef.current !== "previewing" &&
      statusRef.current !== "requesting"
    ) {
      return;
    }
    cleanupMedia();
    smoothLevelsRef.current = emptyLevels();
    setLevels(emptyLevels());
    peakRef.current = 0;
    setPeak(0);
    setSilent(false);
    setSignal(false);
    updateStatus("idle");
  }, [cleanupMedia, updateStatus]);

  const start = useCallback(
    async (options: StartRecordingOptions) => {
      if (statusRef.current === "recording" || statusRef.current === "paused") {
        return;
      }
      // A mic test may still be running; release it before recording starts.
      previewTokenRef.current += 1;
      cleanupMedia();
      setError(null);
      setStreamEnded(false);
      setElapsed(0);
      setChunkCount(0);
      setLevels(emptyLevels());
      smoothLevelsRef.current = emptyLevels();
      peakRef.current = 0;
      setPeak(0);
      setSilent(false);
      setSignal(false);
      hadSoundRef.current = false;
      lastSoundAtRef.current = Date.now();
      chunksRef.current = [];
      pendingWritesRef.current = [];
      pausedAccumRef.current = 0;
      pauseStartedAtRef.current = null;
      updateStatus("requesting");

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof MediaRecorder === "undefined"
      ) {
        updateStatus("idle");
        const message =
          "Browser ini tidak mendukung perekaman audio. Gunakan Chrome, Edge, atau Firefox terbaru.";
        setError(message);
        throw new Error(message);
      }

      let micStream: MediaStream | null = null;
      let displayStream: MediaStream | null = null;

      try {
        const wantsTab = options.source === "tab-mic";

        // Request the share picker first so it keeps the click's transient
        // activation; the mic permission prompt may otherwise invalidate it.
        if (wantsTab) {
          displayStream = await openDisplayAudioStream();
          streamsRef.current.push(displayStream);
        }

        micStream = await openMicStream(options.deviceId);
        streamsRef.current.push(micStream);

        let recordedStream: MediaStream = micStream;

        if (wantsTab && displayStream) {

          const context = new AudioContext();
          audioContextRef.current = context;
          if (context.state !== "running") {
            await context.resume().catch(() => undefined);
          }
          if (context.state !== "running") {
            throw new Error(
              "Browser memblokir pemrosesan audio (AudioContext tidak aktif). Muat ulang halaman lalu coba lagi.",
            );
          }

          const destination = context.createMediaStreamDestination();
          const micSource = context.createMediaStreamSource(micStream);
          const tabSource = context.createMediaStreamSource(displayStream);

          const micGain = context.createGain();
          micGain.gain.value = 0.85;
          const tabGain = context.createGain();
          tabGain.gain.value = 1;

          micSource.connect(micGain).connect(destination);
          tabSource.connect(tabGain).connect(destination);

          const analyser = context.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.75;
          micSource.connect(analyser);
          tabSource.connect(analyser);
          const keepAlive = context.createGain();
          keepAlive.gain.value = 0;
          analyser.connect(keepAlive);
          keepAlive.connect(context.destination);
          analyserRef.current = analyser;

          recordedStream = destination.stream;

          const videoTrack = displayStream.getVideoTracks()[0];
          if (videoTrack) {
            videoTrack.addEventListener("ended", () => {
              if (
                statusRef.current === "recording" ||
                statusRef.current === "paused"
              ) {
                setStreamEnded(true);
              }
            });
          }
        } else {
          const context = new AudioContext();
          audioContextRef.current = context;
          if (context.state !== "running") {
            await context.resume().catch(() => undefined);
          }
          const source = context.createMediaStreamSource(micStream);
          const analyser = context.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.75;
          source.connect(analyser);
          // Keep the analyser in the active graph without echoing to speakers.
          const keepAlive = context.createGain();
          keepAlive.gain.value = 0;
          analyser.connect(keepAlive);
          keepAlive.connect(context.destination);
          analyserRef.current = analyser;
        }

        const candidates = ["audio/webm;codecs=opus", "audio/webm"];
        const mimeType =
          candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) ??
          "";

        const recorder = new MediaRecorder(recordedStream, {
          ...(mimeType ? { mimeType } : {}),
          audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
        });
        mediaRecorderRef.current = recorder;

        const sessionId = options.sessionId;
        sessionIdRef.current = sessionId;

        await saveSession({
          id: sessionId,
          title: options.title,
          course: options.course,
          source: options.source,
          startedAt: Date.now(),
          chunkCount: 0,
          totalBytes: 0,
        });

        recorder.ondataavailable = (event: BlobEvent) => {
          if (!event.data || event.data.size === 0) return;
          const index = chunksRef.current.length;
          chunksRef.current.push(event.data);
          setChunkCount(chunksRef.current.length);
          const totalBytes = chunksRef.current.reduce(
            (sum, chunk) => sum + chunk.size,
            0,
          );

          const write = saveChunk(sessionId, index, event.data)
            .then(() =>
              updateSessionProgress(
                sessionId,
                chunksRef.current.length,
                totalBytes,
              ),
            )
            .catch((storageError) => {
              console.warn("IndexedDB backup failed", storageError);
            });

          pendingWritesRef.current.push(write);
        };

        recorder.onerror = () => {
          setError("Terjadi kesalahan saat merekam audio.");
        };

        recorder.onstop = () => {
          stopResolveRef.current?.();
          stopResolveRef.current = null;
        };

        startedAtRef.current = Date.now();
        pausedAccumRef.current = 0;
        pauseStartedAtRef.current = null;
        recorder.start(CHUNK_TIMESLICE_MS);
        updateStatus("recording");
        startTimer();
        startMeter();
        void refreshDevices();
      } catch (recordingError) {
        cleanupMedia();
        updateStatus("idle");
        const message = micErrorMessage(recordingError);
        setError(message);
        throw recordingError instanceof Error
          ? recordingError
          : new Error(message);
      }
    },
    [
      cleanupMedia,
      openMicStream,
      refreshDevices,
      startMeter,
      startTimer,
      updateStatus,
    ],
  );

  const pause = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    try {
      recorder.pause();
      pauseStartedAtRef.current = Date.now();
      updateStatus("paused");
      if (meterRef.current) {
        clearInterval(meterRef.current);
        meterRef.current = null;
      }
      setLevels(emptyLevels());
      setPeak(0);
      setSilent(false);
      setSignal(false);
    } catch {
      setError("Tidak dapat menjeda rekaman.");
    }
  }, [updateStatus]);

  const resume = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== "paused") return;
    try {
      recorder.resume();
      if (pauseStartedAtRef.current) {
        pausedAccumRef.current += Date.now() - pauseStartedAtRef.current;
        pauseStartedAtRef.current = null;
      }
      lastSoundAtRef.current = Date.now();
      setSilent(false);
      setSignal(false);
      updateStatus("recording");
      startMeter();
    } catch {
      setError("Tidak dapat melanjutkan rekaman.");
    }
  }, [startMeter, updateStatus]);

  const stop = useCallback(async (): Promise<StopRecordingResult> => {
    const recorder = mediaRecorderRef.current;
    const sessionId = sessionIdRef.current;
    updateStatus("stopping");

    const pausedExtra = pauseStartedAtRef.current
      ? Date.now() - pauseStartedAtRef.current
      : 0;
    const durationSeconds = Math.max(
      0,
      Math.round(
        (Date.now() - startedAtRef.current - pausedAccumRef.current - pausedExtra) /
          1000,
      ),
    );

    if (recorder && recorder.state !== "inactive") {
      const stopped = new Promise<void>((resolve) => {
        stopResolveRef.current = resolve;
      });
      try {
        recorder.requestData();
      } catch {
        // requestData can throw in a few browsers; stop() still flushes data.
      }
      try {
        recorder.stop();
      } catch {
        stopResolveRef.current?.();
        stopResolveRef.current = null;
      }
      await Promise.race([
        stopped,
        new Promise<void>((resolve) => setTimeout(resolve, 4000)),
      ]);
    }

    // Wait for every chunk write to IndexedDB to settle.
    await Promise.allSettled(pendingWritesRef.current);

    let chunks = [...chunksRef.current];
    if (!chunks.length && sessionId) {
      // Recovery edge case: the browser killed MediaRecorder but IndexedDB
      // already has the parts.
      chunks = await getSessionChunks(sessionId, true);
    }

    cleanupMedia();
    mediaRecorderRef.current = null;
    updateStatus("idle");
    setElapsed(durationSeconds);
    if (pauseStartedAtRef.current) {
      pausedAccumRef.current += Date.now() - pauseStartedAtRef.current;
      pauseStartedAtRef.current = null;
    }

    if (!chunks.length) {
      const message = "Tidak ada data audio yang terekam.";
      setError(message);
      throw new Error(message);
    }

    return {
      blob: new Blob(chunks, { type: "audio/webm" }),
      chunks,
      durationSeconds,
      sessionId,
      silent: !hadSoundRef.current,
    };
  }, [cleanupMedia, updateStatus]);

  const cancel = useCallback(() => {
    previewTokenRef.current += 1;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;
    cleanupMedia();
    updateStatus("idle");
    setElapsed(0);
    setChunkCount(0);
    smoothLevelsRef.current = emptyLevels();
    setLevels(emptyLevels());
    peakRef.current = 0;
    setPeak(0);
    setSilent(false);
    setSignal(false);
    hadSoundRef.current = false;
  }, [cleanupMedia, updateStatus]);

  const reset = useCallback(() => {
    cancel();
    chunksRef.current = [];
    sessionIdRef.current = "";
    setChunkCount(0);
    setError(null);
    setStreamEnded(false);
  }, [cancel]);

  useEffect(() => {
    return () => {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      cleanupMedia();
    };
  }, [cleanupMedia]);

  return {
    status,
    elapsed,
    levels,
    peak,
    silent,
    signal,
    chunkCount,
    error,
    streamEnded,
    inputDevices,
    start,
    pause,
    resume,
    stop,
    cancel,
    reset,
    startPreview,
    stopPreview,
    refreshDevices,
    isRecording: status === "recording",
    isPaused: status === "paused",
    isPreviewing: status === "previewing",
    isBusy:
      status === "requesting" ||
      status === "stopping" ||
      status === "recording" ||
      status === "paused",
  };
}
