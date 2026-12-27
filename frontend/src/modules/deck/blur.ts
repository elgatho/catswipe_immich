/** Rozmycie pudełkowe RGBA w miejscu (mała bitmapa tła – tanio i bez filtrów CSS). */
export function boxBlur(data: Uint8ClampedArray, width: number, height: number, radius: number, passes = 2): void {
  const tmp = new Uint8ClampedArray(data.length);
  const pass = (src: Uint8ClampedArray, dst: Uint8ClampedArray, dx: number, dy: number) => {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let k = -radius; k <= radius; k++) {
          const px = Math.max(0, Math.min(width - 1, x + k * dx));
          const py = Math.max(0, Math.min(height - 1, y + k * dy));
          const i = (py * width + px) * 4;
          r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; n++;
        }
        const o = (y * width + x) * 4;
        dst[o] = r / n; dst[o + 1] = g / n; dst[o + 2] = b / n; dst[o + 3] = a / n;
      }
    }
  };
  for (let p = 0; p < passes; p++) {
    pass(data, tmp, 1, 0);
    pass(tmp, data, 0, 1);
  }
}

const SIZE = 40;

export async function paintBackdrop(canvas: HTMLCanvasElement, img: HTMLImageElement): Promise<void> {
  // drawImage(img) dekodowałoby całe zdjęcie na wątku UI (zadania >50 ms na wolnym telefonie);
  // createImageBitmap z Bloba dekoduje w tle, a plik przychodzi z pamięci podręcznej przeglądarki
  let small: ImageBitmap;
  try {
    const res = await fetch(img.currentSrc || img.src, { cache: 'force-cache' });
    if (!res.ok) return;
    small = await createImageBitmap(await res.blob(), { resizeWidth: SIZE, resizeHeight: SIZE });
  } catch { return; /* bez tła */ }
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(small, 0, 0);
  small.close();
  try {
    const pixels = ctx.getImageData(0, 0, SIZE, SIZE);
    boxBlur(pixels.data, SIZE, SIZE, 3);
    ctx.putImageData(pixels, 0, 0);
  } catch { /* skażone płótno: zostaje samo pomniejszenie */ }
}
