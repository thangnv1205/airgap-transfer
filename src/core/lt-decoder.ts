import { decodeFrame, decodeMeta, FrameType, type MetaInfo } from './frame.js';
import { dropletIndices, robustSolitonCdf } from './soliton.js';

/** Refuse transfers whose block buffer would exceed this (guards against hostile/garbled headers). */
export const MAX_PAYLOAD_BYTES = 512 * 1024 * 1024;

export type FeedResult =
  | 'invalid' // not a frame of ours / CRC error
  | 'duplicate' // already seen
  | 'accepted'
  | 'new-transfer'; // a different transfer started; previous state was discarded

export interface DecoderProgress {
  transferId: number | null;
  K: number;
  decodedBlocks: number;
  dataFrames: number;
  invalidFrames: number;
  meta: MetaInfo | null;
  /** All blocks recovered and meta known: call getPayload(). */
  complete: boolean;
}

interface Droplet {
  data: Uint8Array;
  pending: Set<number>; // unresolved source blocks still XOR-ed in
}

/** LT fountain decoder using belief-propagation ("peeling"). */
export class LTDecoder {
  private transferId: number | null = null;
  private K = 0;
  private blockSize = 0;
  private cdf: Float64Array | null = null;
  private blocks: (Uint8Array | null)[] = [];
  private decodedBlocks = 0;
  private waiting = new Map<number, Set<Droplet>>(); // block index -> droplets that still contain it
  private seenSeeds = new Set<number>();
  private meta: MetaInfo | null = null;
  private dataFrames = 0;
  private invalidFrames = 0;

  feed(bytes: Uint8Array): FeedResult {
    const frame = decodeFrame(bytes);
    if (!frame || frame.K * frame.blockSize > MAX_PAYLOAD_BYTES) {
      this.invalidFrames++;
      return 'invalid';
    }

    let result: FeedResult = 'accepted';
    if (this.transferId !== frame.transferId) {
      const hadTransfer = this.transferId !== null;
      this.start(frame.transferId, frame.K, frame.blockSize);
      if (hadTransfer) result = 'new-transfer';
    } else if (frame.K !== this.K || frame.blockSize !== this.blockSize) {
      this.invalidFrames++;
      return 'invalid';
    }

    if (frame.type === FrameType.Meta) {
      if (this.meta) return result === 'new-transfer' ? result : 'duplicate';
      const meta = decodeMeta(frame.payload);
      if (!meta || Math.ceil(meta.payloadSize / this.blockSize) !== this.K) {
        this.invalidFrames++;
        return 'invalid';
      }
      this.meta = meta;
      return result;
    }

    if (this.seenSeeds.has(frame.seed)) return 'duplicate';
    this.seenSeeds.add(frame.seed);
    this.dataFrames++;
    if (this.decodedBlocks < this.K) this.addDroplet(frame.seed, frame.payload);
    return result;
  }

  private start(transferId: number, K: number, blockSize: number): void {
    this.transferId = transferId;
    this.K = K;
    this.blockSize = blockSize;
    this.cdf = K > 0 ? robustSolitonCdf(K) : null;
    this.blocks = new Array<Uint8Array | null>(K).fill(null);
    this.decodedBlocks = 0;
    this.waiting = new Map();
    this.seenSeeds = new Set();
    this.meta = null;
    this.dataFrames = 0;
  }

  private addDroplet(seed: number, payload: Uint8Array): void {
    const droplet: Droplet = { data: payload, pending: new Set() };
    for (const idx of dropletIndices(seed, this.K, this.cdf!)) {
      const known = this.blocks[idx];
      if (known) xorInto(droplet.data, known);
      else droplet.pending.add(idx);
    }
    if (droplet.pending.size === 0) return; // redundant
    if (droplet.pending.size === 1) {
      this.resolve([...droplet.pending][0]!, droplet.data);
      return;
    }
    for (const idx of droplet.pending) {
      let set = this.waiting.get(idx);
      if (!set) this.waiting.set(idx, (set = new Set()));
      set.add(droplet);
    }
  }

  /** Mark a block as known and propagate through every droplet that contains it. */
  private resolve(index: number, data: Uint8Array): void {
    const queue: [number, Uint8Array][] = [[index, data]];
    while (queue.length) {
      const [idx, block] = queue.pop()!;
      if (this.blocks[idx]) continue;
      this.blocks[idx] = block;
      this.decodedBlocks++;
      const dependents = this.waiting.get(idx);
      if (!dependents) continue;
      this.waiting.delete(idx);
      for (const d of dependents) {
        xorInto(d.data, block);
        d.pending.delete(idx);
        if (d.pending.size === 1) {
          const last = [...d.pending][0]!;
          this.waiting.get(last)?.delete(d);
          d.pending.clear();
          queue.push([last, d.data]);
        }
      }
    }
  }

  get complete(): boolean {
    return this.meta !== null && this.decodedBlocks === this.K;
  }

  getProgress(): DecoderProgress {
    return {
      transferId: this.transferId,
      K: this.K,
      decodedBlocks: this.decodedBlocks,
      dataFrames: this.dataFrames,
      invalidFrames: this.invalidFrames,
      meta: this.meta,
      complete: this.complete,
    };
  }

  /** The reassembled (possibly compressed) payload, trimmed to meta.payloadSize. */
  getPayload(): { payload: Uint8Array; meta: MetaInfo } {
    if (!this.complete || !this.meta) throw new Error('transfer not complete');
    const out = new Uint8Array(this.meta.payloadSize);
    for (let i = 0; i < this.K; i++) {
      const start = i * this.blockSize;
      out.set(this.blocks[i]!.subarray(0, Math.min(this.blockSize, out.length - start)), start);
    }
    return { payload: out, meta: this.meta };
  }

  reset(): void {
    this.start(0, 0, 0);
    this.transferId = null;
    this.invalidFrames = 0;
  }
}

function xorInto(target: Uint8Array, src: Uint8Array): void {
  for (let i = 0; i < target.length; i++) target[i]! ^= src[i]!;
}
