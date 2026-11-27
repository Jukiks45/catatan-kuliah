"use client";

import type { RecordingSource } from "./types";

const DB_NAME = "kuliahnotes-recorder";
const DB_VERSION = 1;
const CHUNK_STORE = "chunks";
const SESSION_STORE = "sessions";

export interface RecordingSessionMeta {
  id: string;
  title: string;
  course: string;
  source: RecordingSource;
  startedAt: number;
  chunkCount: number;
  totalBytes: number;
}

interface StoredChunk {
  key: string;
  sessionId: string;
  index: number;
  blob: Blob;
  createdAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isSupported(): boolean {
  return typeof window !== "undefined" && "indexedDB" in window;
}

function openDb(): Promise<IDBDatabase | null> {
  if (!isSupported()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CHUNK_STORE)) {
        const chunks = db.createObjectStore(CHUNK_STORE, { keyPath: "key" });
        chunks.createIndex("sessionId", "sessionId", { unique: false });
      }
      if (!db.objectStoreNames.contains(SESSION_STORE)) {
        db.createObjectStore(SESSION_STORE, { keyPath: "id" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });

  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function saveSession(meta: RecordingSessionMeta): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const tx = db.transaction(SESSION_STORE, "readwrite");
  tx.objectStore(SESSION_STORE).put(meta);
  await transactionDone(tx);
}

export async function saveChunk(
  sessionId: string,
  index: number,
  blob: Blob,
): Promise<void> {
  const db = await openDb();
  if (!db) return;

  const chunk: StoredChunk = {
    key: `${sessionId}:${String(index).padStart(4, "0")}`,
    sessionId,
    index,
    blob,
    createdAt: Date.now(),
  };

  const tx = db.transaction(CHUNK_STORE, "readwrite");
  tx.objectStore(CHUNK_STORE).put(chunk);
  await transactionDone(tx);
}

export async function updateSessionProgress(
  sessionId: string,
  chunkCount: number,
  totalBytes: number,
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const tx = db.transaction(SESSION_STORE, "readwrite");
  const store = tx.objectStore(SESSION_STORE);
  const meta = await requestToPromise<RecordingSessionMeta | undefined>(
    store.get(sessionId),
  );
  if (meta) {
    store.put({ ...meta, chunkCount, totalBytes });
  }
  await transactionDone(tx);
}

export async function getSession(
  sessionId: string,
): Promise<RecordingSessionMeta | null> {
  const db = await openDb();
  if (!db) return null;
  const tx = db.transaction(SESSION_STORE, "readonly");
  const result = await requestToPromise<RecordingSessionMeta | undefined>(
    tx.objectStore(SESSION_STORE).get(sessionId),
  );
  return result ?? null;
}

export async function listSessions(): Promise<RecordingSessionMeta[]> {
  const db = await openDb();
  if (!db) return [];
  const tx = db.transaction(SESSION_STORE, "readonly");
  const result = await requestToPromise<RecordingSessionMeta[]>(
    tx.objectStore(SESSION_STORE).getAll(),
  );
  return (result ?? []).sort((a, b) => b.startedAt - a.startedAt);
}

export async function getSessionChunks(
  sessionId: string,
  ascending = true,
): Promise<Blob[]> {
  const db = await openDb();
  if (!db) return [];
  const tx = db.transaction(CHUNK_STORE, "readonly");
  const index = tx.objectStore(CHUNK_STORE).index("sessionId");
  const chunks = await requestToPromise<StoredChunk[]>(index.getAll(sessionId));
  return (chunks ?? [])
    .sort((a, b) => (ascending ? a.index - b.index : b.index - a.index))
    .map((chunk) => chunk.blob);
}

export async function mergeSessionChunks(
  sessionId: string,
): Promise<Blob | null> {
  const chunks = await getSessionChunks(sessionId, true);
  if (!chunks.length) return null;
  return new Blob(chunks, { type: "audio/webm" });
}

export async function deleteSession(sessionId: string): Promise<void> {
  const db = await openDb();
  if (!db) return;

  const tx = db.transaction([CHUNK_STORE, SESSION_STORE], "readwrite");
  const chunkStore = tx.objectStore(CHUNK_STORE);
  const index = chunkStore.index("sessionId");
  const keys = await requestToPromise<IDBValidKey[]>(index.getAllKeys(sessionId));
  keys.forEach((key) => chunkStore.delete(key));
  tx.objectStore(SESSION_STORE).delete(sessionId);
  await transactionDone(tx);
}
