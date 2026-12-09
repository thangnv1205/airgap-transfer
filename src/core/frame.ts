import { crc32 } from './crc32.js';

/*
 * Wire format (little-endian):
 *   0  u8   magic 0xA6
 *   1  u8   version
 *   2  u8   type (0 = meta, 1 = data)
 *   3  u32  transferId
 *   7  u32  seed           (data: droplet seed; meta: 0)
 *  11  u32  K              (number of source blocks)
 *  15  u16  blockSize
 *  17  ...  payload        (data: blockSize bytes droplet; meta: see MetaInfo)
 *  -4  u32  CRC-32 of everything before it
 */
export const MAGIC = 0xa6;
export const VERSION = 1;
export const HEADER_SIZE = 17;
export const TRAILER_SIZE = 4;

export enum FrameType {
  Meta = 0,
  Data = 1,
}

export interface FrameHeader {
  type: FrameType;
  transferId: number;
  seed: number;
  K: number;
  blockSize: number;
}

export interface Frame extends FrameHeader {
  payload: Uint8Array;
}

export interface MetaInfo {
  fileName: string;
  mimeType: string;
  /** Size of the original file. */
  fileSize: number;
  /** Size of the byte stream split into blocks (compressed size when `compressed`). */
  payloadSize: number;
  compressed: boolean;
  /** SHA-256 of the original file. */
  sha256: Uint8Array;
}

export const MAX_NAME_BYTES = 255;
export const MAX_MIME_BYTES = 127;

export function encodeFrame(f: Frame): Uint8Array {
  const out = new Uint8Array(HEADER_SIZE + f.payload.length + TRAILER_SIZE);
  const v = new DataView(out.buffer);
  v.setUint8(0, MAGIC);
  v.setUint8(1, VERSION);
  v.setUint8(2, f.type);
  v.setUint32(3, f.transferId >>> 0, true);
  v.setUint32(7, f.seed >>> 0, true);
  v.setUint32(11, f.K >>> 0, true);
  v.setUint16(15, f.blockSize, true);
  out.set(f.payload, HEADER_SIZE);
  const end = HEADER_SIZE + f.payload.length;
  v.setUint32(end, crc32(out.subarray(0, end)), true);
  return out;
}

/** Returns null for anything malformed or failing CRC. Never throws. */
export function decodeFrame(bytes: Uint8Array): Frame | null {
  if (bytes.length < HEADER_SIZE + TRAILER_SIZE) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint8(0) !== MAGIC || v.getUint8(1) !== VERSION) return null;
  const type = v.getUint8(2);
  if (type !== FrameType.Meta && type !== FrameType.Data) return null;
  const end = bytes.length - TRAILER_SIZE;
  if (crc32(bytes.subarray(0, end)) !== v.getUint32(end, true)) return null;
  const frame: Frame = {
    type,
    transferId: v.getUint32(3, true),
    seed: v.getUint32(7, true),
    K: v.getUint32(11, true),
    blockSize: v.getUint16(15, true),
    payload: bytes.slice(HEADER_SIZE, end),
  };
  if (frame.blockSize === 0) return null;
  if (type === FrameType.Data && (frame.K === 0 || frame.payload.length !== frame.blockSize)) return null;
  return frame;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Truncate a string so its UTF-8 encoding fits in maxBytes without splitting a code point. */
function utf8Truncate(s: string, maxBytes: number): Uint8Array {
  let bytes = enc.encode(s);
  if (bytes.length <= maxBytes) return bytes;
  const chars = [...s];
  while (chars.length && (bytes = enc.encode(chars.join(''))).length > maxBytes) chars.pop();
  return bytes;
}

export function encodeMeta(m: MetaInfo): Uint8Array {
  if (m.sha256.length !== 32) throw new RangeError('sha256 must be 32 bytes');
  const name = utf8Truncate(m.fileName, MAX_NAME_BYTES);
  const mime = utf8Truncate(m.mimeType, MAX_MIME_BYTES);
  const out = new Uint8Array(1 + name.length + 1 + mime.length + 4 + 4 + 1 + 32);
  const v = new DataView(out.buffer);
  let o = 0;
  out[o++] = name.length;
  out.set(name, o);
  o += name.length;
  out[o++] = mime.length;
  out.set(mime, o);
  o += mime.length;
  v.setUint32(o, m.fileSize, true);
  o += 4;
  v.setUint32(o, m.payloadSize, true);
  o += 4;
  out[o++] = m.compressed ? 1 : 0;
  out.set(m.sha256, o);
  return out;
}

export function decodeMeta(payload: Uint8Array): MetaInfo | null {
  const v = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  let o = 0;
  const need = (n: number) => o + n <= payload.length;
  if (!need(1)) return null;
  const nameLen = payload[o++]!;
  if (!need(nameLen + 1)) return null;
  const fileName = dec.decode(payload.subarray(o, o + nameLen));
  o += nameLen;
  const mimeLen = payload[o++]!;
  if (!need(mimeLen + 4 + 4 + 1 + 32)) return null;
  const mimeType = dec.decode(payload.subarray(o, o + mimeLen));
  o += mimeLen;
  const fileSize = v.getUint32(o, true);
  o += 4;
  const payloadSize = v.getUint32(o, true);
  o += 4;
  const compressed = payload[o++] === 1;
  const sha256 = payload.slice(o, o + 32);
  return { fileName, mimeType, fileSize, payloadSize, compressed, sha256 };
}
