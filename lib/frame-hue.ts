let sharedCanvas: HTMLCanvasElement | null = null;

function getSamplingContext() {
  if (typeof document === "undefined") return null;
  if (!sharedCanvas) {
    sharedCanvas = document.createElement("canvas");
    sharedCanvas.width = 24;
    sharedCanvas.height = 16;
  }
  return sharedCanvas.getContext("2d", { willReadFrequently: true });
}

export function frameHueAndLuminance(source: CanvasImageSource): { hue: number | null; luminance: number } {
  try {
    const context = getSamplingContext();
    if (!context || !sharedCanvas) return { hue: null, luminance: 0.5 };
    context.clearRect(0, 0, sharedCanvas.width, sharedCanvas.height);
    context.drawImage(source, 0, 0, sharedCanvas.width, sharedCanvas.height);
    const { data } = context.getImageData(0, 0, sharedCanvas.width, sharedCanvas.height);
    const weights = new Float32Array(24);
    let lumSum = 0;
    let lumCount = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a >= 128) {
        lumSum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        lumCount++;
      }
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const range = max - min;
      if (a < 192 || max < 45 || range < 28) continue;
      const hue = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
      weights[Math.round((hue + 6) * 4) % weights.length] += range;
    }
    let strongest = 0;
    for (let i = 1; i < weights.length; i++) {
      if (weights[i] > weights[strongest]) strongest = i;
    }
    return {
      hue: weights[strongest] >= 380 ? strongest * 15 : null,
      luminance: lumCount ? lumSum / lumCount : 0.5,
    };
  } catch {
    sharedCanvas = null;
    // Some external artwork may load for display but deny pixel access.
    return { hue: null, luminance: 0.5 };
  }
}

export function frameHue(source: CanvasImageSource): number | null {
  return frameHueAndLuminance(source).hue;
}
