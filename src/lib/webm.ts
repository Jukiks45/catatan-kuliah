/**
 * MediaRecorder emits the WebM/EBML header only in the first `dataavailable`
 * chunk. Later timeslice chunks are bare clusters, which most decoders refuse
 * to play or transcribe. We reuse the first chunk's header so every part is a
 * self-contained WebM stream.
 */
const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3];
const CLUSTER_ID = [0x1f, 0x43, 0xb6, 0x75];
const HEADER_SCAN_BYTES = 64 * 1024;

function findSequence(haystack: Uint8Array, needle: number[], from = 0) {
  if (!needle.length) return -1;
  outer: for (let index = from; index <= haystack.length - needle.length; index += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) continue outer;
    }
    return index;
  }
  return -1;
}

function startsWith(haystack: Uint8Array, needle: number[]) {
  if (haystack.length < needle.length) return false;
  return needle.every((value, index) => haystack[index] === value);
}

export async function extractWebmHeader(
  firstChunk: Blob,
): Promise<Uint8Array | null> {
  try {
    const head = new Uint8Array(
      await firstChunk.slice(0, HEADER_SCAN_BYTES).arrayBuffer(),
    );
    if (!startsWith(head, EBML_MAGIC)) return null;
    const clusterStart = findSequence(head, CLUSTER_ID);
    if (clusterStart <= 0) return null;
    return head.slice(0, clusterStart);
  } catch {
    return null;
  }
}

export async function withWebmHeader(
  chunk: Blob,
  header: Uint8Array | null,
): Promise<Blob> {
  if (!header || !header.length) return chunk;
  try {
    const prefix = new Uint8Array(await chunk.slice(0, 4).arrayBuffer());
    if (startsWith(prefix, EBML_MAGIC)) return chunk;
    const headerBuffer = new ArrayBuffer(header.byteLength);
    new Uint8Array(headerBuffer).set(header);
    return new Blob([headerBuffer, chunk], { type: "audio/webm" });
  } catch {
    return chunk;
  }
}
