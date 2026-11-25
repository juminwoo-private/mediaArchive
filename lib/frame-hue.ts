export function frameHue(source: CanvasImageSource): number | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 16;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const weights = new Float32Array(24);
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const range = max - min;
      if (data[i + 3] < 192 || max < 45 || range < 28) continue;
      const hue = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
      weights[Math.round((hue + 6) * 4) % weights.length] += range;
    }
    let strongest = 0;
    for (let i = 1; i < weights.length; i++) {
      if (weights[i] > weights[strongest]) strongest = i;
    }
    return weights[strongest] >= 380 ? strongest * 15 : null;
  } catch {
    // Some external artwork may load for display but deny pixel access.
    return null;
  }
}
