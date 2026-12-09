import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import {
  crc32,
  decodeFrame,
  decodeMeta,
  dropletIndices,
  encodeFrame,
  encodeMeta,
  FrameType,
  LTDecoder,
  LTEncoder,
  Mulberry32,
  pickIndices,
  prepareFile,
  restoreFile,
  robustSolitonCdf,
  sampleDegree,
  sha256,
  type MetaInfo,
} from '../src/core/index.js';
import { bytesToQr, rasterizeQr } from '../src/core/qr.js';

function randomBytes(n: number, seed = 1): Uint8Array {
  const rng = new Mulberry32(seed);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = rng.nextInt(256);
  return out;
}

function shuffle<T>(arr: T[], seed: number): T[] {
  const rng = new Mulberry32(seed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.nextInt(i + 1);
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

const DUMMY_HASH = new Uint8Array(32).fill(7);
function rawMeta(size: number, name = 'f.bin'): MetaInfo {
  return { fileName: name, mimeType: 'application/octet-stream', fileSize: size, payloadSize: size, compressed: false, sha256: DUMMY_HASH };
}

/** Feed frames until complete; returns number of frames fed. */
function pump(dec: LTDecoder, frames: Iterable<Uint8Array>, limit = Infinity): number {
  let n = 0;
  for (const f of frames) {
    if (dec.complete || n >= limit) break;
    dec.feed(f);
    n++;
  }
  return n;
}

function* stream(enc: LTEncoder): Generator<Uint8Array> {
  for (;;) yield enc.nextFrame();
}

describe('PRNG', () => {
  it('is deterministic per seed and differs across seeds', () => {
    const a = new Mulberry32(42);
    const b = new Mulberry32(42);
    const c = new Mulberry32(43);
    const sa = Array.from({ length: 20 }, () => a.next());
    expect(Array.from({ length: 20 }, () => b.next())).toEqual(sa);
    expect(Array.from({ length: 20 }, () => c.next())).not.toEqual(sa);
  });

  it('matches a fixed reference sequence (protocol stability)', () => {
    const r = new Mulberry32(0);
    const ints = Array.from({ length: 5 }, () => r.nextInt(1_000_000));
    expect(ints).toMatchInlineSnapshot(`
      [
        266429,
        329,
        223272,
        146202,
        467327,
      ]
    `);
  });

  it('nextInt stays in range', () => {
    const r = new Mulberry32(9);
    for (let i = 0; i < 10_000; i++) {
      const v = r.nextInt(7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
    }
  });
});

describe('Robust Soliton', () => {
  it.each([1, 2, 10, 100, 2621])('CDF is monotone and ends at 1 (K=%i)', (K) => {
    const cdf = robustSolitonCdf(K);
    expect(cdf.length).toBe(K);
    for (let i = 1; i < K; i++) expect(cdf[i]!).toBeGreaterThanOrEqual(cdf[i - 1]!);
    expect(cdf[K - 1]).toBe(1);
  });

  it('rejects K < 1', () => {
    expect(() => robustSolitonCdf(0)).toThrow();
  });

  it('produces mostly low degrees with a meaningful share of degree 1', () => {
    const cdf = robustSolitonCdf(1000);
    const rng = new Mulberry32(5);
    const degs = Array.from({ length: 20_000 }, () => sampleDegree(rng, cdf));
    const ones = degs.filter((d) => d === 1).length / degs.length;
    const mean = degs.reduce((a, b) => a + b, 0) / degs.length;
    expect(ones).toBeGreaterThan(0.01);
    expect(mean).toBeGreaterThan(2);
    expect(mean).toBeLessThan(30);
    expect(Math.max(...degs)).toBeLessThanOrEqual(1000);
  });

  it('pickIndices returns distinct in-range indices for small and large degrees', () => {
    const rng = new Mulberry32(3);
    for (const [K, d] of [[10, 3], [10, 9], [10, 10], [500, 400], [500, 2]] as const) {
      const idx = pickIndices(rng, K, d);
      expect(new Set(idx).size).toBe(d);
      expect(idx.every((i) => i >= 0 && i < K)).toBe(true);
    }
  });

  it('dropletIndices is deterministic', () => {
    const cdf = robustSolitonCdf(50);
    expect(dropletIndices(1234, 50, cdf)).toEqual(dropletIndices(1234, 50, cdf));
  });
});

describe('CRC32', () => {
  it('matches known vectors', () => {
    expect(crc32(new Uint8Array())).toBe(0);
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('Frame', () => {
  const base = { type: FrameType.Data, transferId: 0xdeadbeef, seed: 99, K: 3, blockSize: 4, payload: new Uint8Array([1, 2, 3, 4]) };

  it('round-trips', () => {
    const f = decodeFrame(encodeFrame(base));
    expect(f).toEqual(base);
  });

  it('rejects any single corrupted byte', () => {
    const bytes = encodeFrame(base);
    for (let i = 0; i < bytes.length; i++) {
      const bad = bytes.slice();
      bad[i]! ^= 0x10;
      expect(decodeFrame(bad)).toBeNull();
    }
  });

  it('rejects truncated and foreign input', () => {
    const bytes = encodeFrame(base);
    expect(decodeFrame(bytes.subarray(0, bytes.length - 1))).toBeNull();
    expect(decodeFrame(new Uint8Array(3))).toBeNull();
    expect(decodeFrame(new TextEncoder().encode('https://example.com/some-random-qr-code'))).toBeNull();
  });

  it('meta round-trips, including unicode names, and truncates long names safely', () => {
    const m: MetaInfo = { fileName: 'báo cáo 📄.pdf', mimeType: 'application/pdf', fileSize: 123456, payloadSize: 100000, compressed: true, sha256: DUMMY_HASH };
    expect(decodeMeta(encodeMeta(m))).toEqual(m);
    const long = decodeMeta(encodeMeta({ ...m, fileName: 'ệ'.repeat(300) }))!;
    expect(new TextEncoder().encode(long.fileName).length).toBeLessThanOrEqual(255);
    expect(long.fileName).toBe('ệ'.repeat(long.fileName.length));
  });

  it('rejects malformed meta', () => {
    expect(decodeMeta(new Uint8Array([200, 1, 2]))).toBeNull();
  });
});

describe('LT encode/decode', () => {
  it.each([
    ['1 byte', 1],
    ['exactly one block', 400],
    ['not a multiple of blockSize', 401],
    ['several blocks', 10_007],
  ])('reconstructs %s in order', (_label, size) => {
    const data = randomBytes(size, size);
    const enc = new LTEncoder(data, rawMeta(size));
    const dec = new LTDecoder();
    pump(dec, stream(enc), 100_000);
    expect(dec.complete).toBe(true);
    expect(dec.getPayload().payload).toEqual(data);
  });

  it('handles an empty file with meta frames only', () => {
    const enc = new LTEncoder(new Uint8Array(), rawMeta(0));
    expect(enc.K).toBe(0);
    const dec = new LTDecoder();
    dec.feed(enc.nextFrame());
    dec.feed(enc.nextFrame());
    expect(dec.complete).toBe(true);
    expect(dec.getPayload().payload.length).toBe(0);
  });

  it('survives 30% random loss, shuffled order, duplicates, and joining mid-stream', () => {
    const size = 50_000;
    const data = randomBytes(size, 77);
    const enc = new LTEncoder(data, rawMeta(size), { blockSize: 300 });
    for (let i = 0; i < 1000; i++) enc.nextFrame(); // receiver starts late
    const frames: Uint8Array[] = [];
    for (let i = 0; i < enc.K * 3; i++) frames.push(enc.nextFrame());
    const lossRng = new Mulberry32(1);
    const kept = frames.filter(() => lossRng.next() >= 0.3);
    const withDupes = shuffle([...kept, ...kept.slice(0, 50)], 2);

    const dec = new LTDecoder();
    pump(dec, withDupes);
    expect(dec.complete).toBe(true);
    expect(dec.getPayload().payload).toEqual(data);
  });

  it('needs only modest overhead (data frames / K)', () => {
    const size = 400 * 500;
    const enc = new LTEncoder(randomBytes(size, 3), rawMeta(size));
    const ratios: number[] = [];
    for (let trial = 0; trial < 5; trial++) {
      const e = new LTEncoder(randomBytes(size, 3), rawMeta(size), { firstSeed: trial * 100_000 });
      const dec = new LTDecoder();
      pump(dec, stream(e));
      ratios.push(dec.getProgress().dataFrames / enc.K);
    }
    const avg = ratios.reduce((a, b) => a + b, 0) / ratios.length;
    expect(avg).toBeLessThan(1.35);
  });

  it('reconstructs ~1 MB', () => {
    const size = 1_000_000;
    const data = randomBytes(size, 1);
    const enc = new LTEncoder(data, rawMeta(size), { blockSize: 1000 });
    const dec = new LTDecoder();
    pump(dec, stream(enc));
    expect(dec.complete).toBe(true);
    expect(dec.getPayload().payload).toEqual(data);
  });

  it('switches cleanly to a new transfer and ignores corrupted frames', () => {
    const a = new LTEncoder(randomBytes(2000, 1), rawMeta(2000), { transferId: 1 });
    const bData = randomBytes(3000, 2);
    const b = new LTEncoder(bData, rawMeta(3000), { transferId: 2 });
    const dec = new LTDecoder();
    for (let i = 0; i < 3; i++) dec.feed(a.nextFrame());
    const first = b.nextFrame();
    expect(dec.feed(first)).toBe('new-transfer');
    const corrupt = b.nextFrame().slice();
    corrupt[20]! ^= 1;
    expect(dec.feed(corrupt)).toBe('invalid');
    pump(dec, stream(b));
    expect(dec.getPayload().payload).toEqual(bData);
    expect(dec.getProgress().invalidFrames).toBe(1);
  });

  it('is not complete until meta arrives, even if all blocks are decoded', () => {
    const data = randomBytes(1200, 4);
    const enc = new LTEncoder(data, rawMeta(1200), { transferId: 5, firstSeed: 10 });
    const dec = new LTDecoder();
    for (let s = 10; s < 200 && dec.getProgress().decodedBlocks < enc.K; s++) dec.feed(enc.dataFrame(s));
    expect(dec.getProgress().decodedBlocks).toBe(enc.K);
    expect(dec.complete).toBe(false);
    dec.feed(enc.getMetaFrame());
    expect(dec.getPayload().payload).toEqual(data);
  });
});

describe('File preparation', () => {
  it('compresses compressible data and restores with a verified hash', async () => {
    const data = new TextEncoder().encode('xin chào '.repeat(2000));
    const prep = await prepareFile(data, 'a.txt', 'text/plain');
    expect(prep.meta.compressed).toBe(true);
    expect(prep.payload.length).toBeLessThan(data.length);
    expect(prep.meta.sha256).toEqual(await sha256(data));
    const out = await restoreFile(prep.payload, prep.meta);
    expect(out.verified).toBe(true);
    expect(out.data).toEqual(data);
  });

  it('keeps incompressible data raw', async () => {
    const data = randomBytes(5000);
    const prep = await prepareFile(data, 'r.bin', '');
    expect(prep.meta.compressed).toBe(false);
    expect(prep.meta.mimeType).toBe('application/octet-stream');
    expect(prep.payload).toEqual(data);
  });

  it('reports a hash mismatch', async () => {
    const data = randomBytes(100);
    const prep = await prepareFile(data, 'r.bin', '', { compress: false });
    const tampered = prep.payload.slice();
    tampered[0]! ^= 1;
    expect((await restoreFile(tampered, prep.meta)).verified).toBe(false);
  });
});

describe('End-to-end through real QR codes', () => {
  async function transferViaQr(data: Uint8Array, blockSize: number, lossRate: number) {
    const prep = await prepareFile(data, 'tài liệu.bin', 'application/octet-stream');
    const enc = new LTEncoder(prep.payload, prep.meta, { blockSize });
    const dec = new LTDecoder();
    const loss = new Mulberry32(11);
    let shown = 0;
    while (!dec.complete && shown < enc.K * 4 + 50) {
      const frame = enc.nextFrame();
      shown++;
      if (loss.next() < lossRate) continue; // camera missed this frame
      const img = rasterizeQr(bytesToQr(frame, 'L'), 2, 4);
      const scanned = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
      expect(scanned, 'QR must be readable').not.toBeNull();
      dec.feed(Uint8Array.from(scanned!.binaryData));
    }
    expect(dec.complete).toBe(true);
    const { payload, meta } = dec.getPayload();
    return { restored: await restoreFile(payload, meta), shown };
  }

  it('transfers a binary file byte-for-byte with 20% frame loss', async () => {
    const data = randomBytes(6000, 21);
    const { restored } = await transferViaQr(data, 400, 0.2);
    expect(restored.verified).toBe(true);
    expect(restored.meta.fileName).toBe('tài liệu.bin');
    expect(restored.data).toEqual(data);
  }, 60_000);

  it('transfers a compressible text file', async () => {
    const data = new TextEncoder().encode(Array.from({ length: 400 }, (_, i) => `dòng ${i}: dữ liệu thử nghiệm\n`).join(''));
    const { restored } = await transferViaQr(data, 300, 0);
    expect(restored.meta.compressed).toBe(true);
    expect(restored.verified).toBe(true);
    expect(restored.data).toEqual(data);
  }, 60_000);
});
