import { encodeFrame, encodeMeta, FrameType, type MetaInfo } from './frame.js';
import { dropletIndices, robustSolitonCdf } from './soliton.js';

export interface EncoderOptions {
  /** Bytes per source block. Default 400. */
  blockSize?: number;
  /** Emit one meta frame every N frames (the very first frame is always meta). Default 10. */
  metaEvery?: number;
  /** Fixed transfer id (tests). Random by default. */
  transferId?: number;
  /** First droplet seed (tests). Random by default. */
  firstSeed?: number;
}

function random32(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0]!;
}

/** Rateless LT fountain encoder: produces an endless stream of frames; any ~1.1·K data frames reconstruct the payload. */
export class LTEncoder {
  readonly K: number;
  readonly blockSize: number;
  readonly transferId: number;
  private readonly blocks: Uint8Array[];
  private readonly cdf: Float64Array | null;
  private readonly metaFrame: Uint8Array;
  private readonly metaEvery: number;
  private seed: number;
  private count = 0;

  constructor(payload: Uint8Array, meta: MetaInfo, opts: EncoderOptions = {}) {
    this.blockSize = opts.blockSize ?? 400;
    if (!Number.isInteger(this.blockSize) || this.blockSize < 1 || this.blockSize > 0xffff) {
      throw new RangeError(`blockSize must be 1..65535, got ${this.blockSize}`);
    }
    if (payload.length !== meta.payloadSize) throw new RangeError('payload length does not match meta.payloadSize');
    this.metaEvery = Math.max(2, opts.metaEvery ?? 10);
    this.transferId = (opts.transferId ?? random32()) >>> 0;
    this.seed = (opts.firstSeed ?? random32()) >>> 0;

    this.K = Math.ceil(payload.length / this.blockSize);
    this.blocks = [];
    for (let i = 0; i < this.K; i++) {
      const block = new Uint8Array(this.blockSize); // zero padded
      block.set(payload.subarray(i * this.blockSize, (i + 1) * this.blockSize));
      this.blocks.push(block);
    }
    this.cdf = this.K > 0 ? robustSolitonCdf(this.K) : null;

    this.metaFrame = encodeFrame({
      type: FrameType.Meta,
      transferId: this.transferId,
      seed: 0,
      K: this.K,
      blockSize: this.blockSize,
      payload: encodeMeta(meta),
    });
  }

  /** Data frame for a specific seed. */
  dataFrame(seed: number): Uint8Array {
    if (!this.cdf) throw new Error('empty payload has no data frames');
    const droplet = new Uint8Array(this.blockSize);
    for (const idx of dropletIndices(seed, this.K, this.cdf)) {
      const block = this.blocks[idx]!;
      for (let i = 0; i < this.blockSize; i++) droplet[i]! ^= block[i]!;
    }
    return encodeFrame({
      type: FrameType.Data,
      transferId: this.transferId,
      seed,
      K: this.K,
      blockSize: this.blockSize,
      payload: droplet,
    });
  }

  getMetaFrame(): Uint8Array {
    return this.metaFrame;
  }

  /** Next frame in the endless broadcast sequence. */
  nextFrame(): Uint8Array {
    const n = this.count++;
    if (this.K === 0 || n % this.metaEvery === 0) return this.metaFrame;
    const frame = this.dataFrame(this.seed);
    this.seed = (this.seed + 1) >>> 0;
    return frame;
  }

  /** Frames emitted so far. */
  get framesSent(): number {
    return this.count;
  }
}
