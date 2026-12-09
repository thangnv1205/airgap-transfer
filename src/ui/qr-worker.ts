import jsQR from 'jsqr';

const ctx = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent) => void) | null;
};

ctx.onmessage = (e: MessageEvent): void => {
  const { data, width, height } = e.data as {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  };
  const result = jsQR(data, width, height, { inversionAttempts: 'dontInvert' });
  if (result) {
    const bytes = Uint8Array.from(result.binaryData);
    ctx.postMessage({ bytes }, [bytes.buffer]);
  } else {
    ctx.postMessage({ bytes: null });
  }
};
