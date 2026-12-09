import QRCode from 'qrcode';

export type EccLevel = 'L' | 'M' | 'Q' | 'H';

export interface QrMatrix {
  size: number;
  /** size*size modules, row-major, 1 = dark. */
  modules: Uint8Array;
}

/** Encode raw bytes as a single byte-mode QR symbol (smallest version that fits). */
export function bytesToQr(bytes: Uint8Array, ecc: EccLevel = 'L'): QrMatrix {
  const qr = QRCode.create([{ data: bytes, mode: 'byte' }], { errorCorrectionLevel: ecc });
  return { size: qr.modules.size, modules: qr.modules.data };
}

/** Render a QR matrix to RGBA pixels (black on white) with a quiet zone of `margin` modules. */
export function rasterizeQr(
  qr: QrMatrix,
  scale = 4,
  margin = 4,
): { data: Uint8ClampedArray; width: number; height: number } {
  const width = (qr.size + margin * 2) * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (!qr.modules[r * qr.size + c]) continue;
      for (let y = 0; y < scale; y++) {
        const row = ((r + margin) * scale + y) * width;
        for (let x = 0; x < scale; x++) {
          const p = (row + (c + margin) * scale + x) * 4;
          data[p] = data[p + 1] = data[p + 2] = 0;
        }
      }
    }
  }
  return { data, width, height: width };
}
