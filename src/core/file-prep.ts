import type { MetaInfo } from './frame.js';

export interface PreparedPayload {
  payload: Uint8Array;
  meta: MetaInfo;
}

export interface RestoredFile {
  data: Uint8Array;
  meta: MetaInfo;
  /** SHA-256 of the restored bytes matches the sender's hash. */
  verified: boolean;
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export const canCompress = (): boolean => typeof CompressionStream !== 'undefined';

/** Hash the file, optionally deflate it (kept only if smaller), and build the metadata. */
export async function prepareFile(
  data: Uint8Array,
  fileName: string,
  mimeType: string,
  opts: { compress?: boolean } = {},
): Promise<PreparedPayload> {
  const hash = await sha256(data);
  let payload = data;
  let compressed = false;
  if ((opts.compress ?? true) && canCompress() && data.length > 0) {
    try {
      const deflated = await pipe(data, new CompressionStream('deflate-raw'));
      if (deflated.length < data.length) {
        payload = deflated;
        compressed = true;
      }
    } catch {
      /* send uncompressed */
    }
  }
  return {
    payload,
    meta: {
      fileName,
      mimeType: mimeType || 'application/octet-stream',
      fileSize: data.length,
      payloadSize: payload.length,
      compressed,
      sha256: hash,
    },
  };
}

/** Inverse of prepareFile: inflate if needed and verify the hash. Throws only if inflation fails. */
export async function restoreFile(payload: Uint8Array, meta: MetaInfo): Promise<RestoredFile> {
  const data = meta.compressed ? await pipe(payload, new DecompressionStream('deflate-raw')) : payload;
  const actual = await sha256(data);
  const verified = data.length === meta.fileSize && actual.every((b, i) => b === meta.sha256[i]);
  return { data, meta, verified };
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
