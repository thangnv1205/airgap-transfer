import { Mulberry32 } from './prng.js';

export const SOLITON_C = 0.1;
export const SOLITON_DELTA = 0.05;

/**
 * Robust Soliton degree distribution for K source blocks.
 * Returns the CDF: cdf[d-1] = P(degree <= d), for d = 1..K.
 */
export function robustSolitonCdf(K: number, c = SOLITON_C, delta = SOLITON_DELTA): Float64Array {
  if (!Number.isInteger(K) || K < 1) throw new RangeError(`K must be a positive integer, got ${K}`);

  const pdf = new Float64Array(K + 1); // index = degree
  pdf[1] = 1 / K;
  for (let d = 2; d <= K; d++) pdf[d] = 1 / (d * (d - 1));

  const S = c * Math.log(K / delta) * Math.sqrt(K);
  const spike = Math.min(K, Math.max(1, Math.floor(K / S)));
  for (let d = 1; d < spike; d++) pdf[d]! += S / (K * d);
  pdf[spike]! += Math.max(0, (S * Math.log(S / delta)) / K);

  let total = 0;
  for (let d = 1; d <= K; d++) total += pdf[d]!;

  const cdf = new Float64Array(K);
  let acc = 0;
  for (let d = 1; d <= K; d++) {
    acc += pdf[d]! / total;
    cdf[d - 1] = acc;
  }
  cdf[K - 1] = 1;
  return cdf;
}

export function sampleDegree(rng: Mulberry32, cdf: Float64Array): number {
  const r = rng.next();
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (r < cdf[mid]!) hi = mid;
    else lo = mid + 1;
  }
  return lo + 1;
}

/** `degree` distinct indices in [0, K), chosen deterministically from rng. */
export function pickIndices(rng: Mulberry32, K: number, degree: number): number[] {
  const d = Math.min(degree, K);
  if (d * 2 > K) {
    // Partial Fisher–Yates: cheap when d is a large fraction of K.
    const pool = Array.from({ length: K }, (_, i) => i);
    for (let i = 0; i < d; i++) {
      const j = i + rng.nextInt(K - i);
      const tmp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = tmp;
    }
    return pool.slice(0, d);
  }
  const set = new Set<number>();
  while (set.size < d) set.add(rng.nextInt(K));
  return [...set];
}

/** The source-block indices XOR-ed into the droplet identified by `seed`. Shared by encoder and decoder. */
export function dropletIndices(seed: number, K: number, cdf: Float64Array): number[] {
  const rng = new Mulberry32(seed);
  return pickIndices(rng, K, sampleDegree(rng, cdf));
}
