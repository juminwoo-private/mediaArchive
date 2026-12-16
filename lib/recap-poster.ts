import type { RecapData } from "./stats-recap";

export type PosterStyle = "story" | "ticket";
export type PosterColor = "violet" | "sunset";

// Only same-origin archive URLs or a local file chosen by the user.
function loadPhoto(src: string, signal: AbortSignal) {
  return new Promise<HTMLImageElement | null>(resolve => {
    if (signal.aborted || new URL(src, location.href).origin !== location.origin) return resolve(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    const done = (photo: HTMLImageElement | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      img.onload = img.onerror = null;
      if (!photo) img.removeAttribute("src");
      resolve(photo);
    };
    const cancel = () => done(null);
    const timer = setTimeout(cancel, 3000);
    signal.addEventListener("abort", cancel);
    img.onload = () => done(img);
    img.onerror = cancel;
    img.src = src;
  });
}

// Fit the whole photograph, including people near the edges, at most 1:1.
// Uniformly sized posters can have very different usable areas for wide covers.
export function coverPlacement(width: number, height: number, style: PosterStyle) {
  const story = style === "story";
  const maxW = story ? 1080 : 744;
  const maxH = story ? 1090 : 588;
  const scale = Math.min(1, maxW / width, maxH / height);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const tiny = w < maxW * .5 && h < maxH * .5;
  const y = story ? Math.max(0, Math.round(492 - h / 2)) : Math.round((maxH - h) / 2);
  return { w, h, x: Math.round((maxW - w) / 2), y, tiny,
    score: w * h, enough: w === maxW && h >= maxW * .55 };
}

async function pickCover(sources: string[], style: PosterStyle, signal: AbortSignal) {
  let best: HTMLImageElement | null = null;
  let score = -1;
  // Check a pair at a time so one missing profile can't block its first alternative.
  for (let i = 0; i < sources.length; i += 2) {
    const pair = await Promise.all(sources.slice(i, i + 2).map(src => loadPhoto(src, signal)));
    signal.throwIfAborted();
    for (const image of pair) {
      if (!image || Math.min(image.naturalWidth, image.naturalHeight) < 96) continue;
      const fit = coverPlacement(image.naturalWidth, image.naturalHeight, style);
      if (fit.enough) return image;
      if (fit.score > score) {
        best = image;
        score = fit.score;
      }
    }
  }
  return best;
}

export async function makePoster(data: RecapData, style: PosterStyle, color: PosterColor,
  cover: string, signed: boolean, signal: AbortSignal) {
  const sources = cover === "auto" ? data.covers : cover === "vinyl" ? [] : [cover];
  const photo = await pickCover(sources, style, signal);
  const placement = photo && coverPlacement(photo.naturalWidth, photo.naturalHeight, style);
  await document.fonts.ready;
  signal.throwIfAborted();
  const story = style === "story";
  const canvas = document.createElement("canvas");
  const w = canvas.width = story ? 1080 : 900;
  const h = canvas.height = story ? 1920 : 1400;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Canvas unavailable");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const violet = color === "violet";
  const accent = violet ? "#d4ff63" : "#ffdf9e";
  const paper = "#fff6df";
  const ink = violet ? "#120e2a" : "#230b1b";
  const pop = violet ? "#4735cd" : "#bf2833";
  const lead = data.topPersons[0];
  const title = lead?.name || "My Playlist";
  const stamp = data.month.replace("-", " / ");
  const signature = signed ? "@" + data.username : "MEDIA ARCHIVE";
  const sans = 'Arial, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  const mono = 'Consolas, "Courier New", monospace';

  function text(value: string, x: number, y: number, size: number, fill: string, max: number,
    align: CanvasTextAlign = "left", face = sans, weight = "bold") {
    ctx!.font = weight + " " + size + "px " + face;
    if (ctx!.measureText(value).width > max) {
      const smaller = Math.max(size * .55, Math.floor(max / ctx!.measureText(value).width * size));
      ctx!.font = weight + " " + smaller + "px " + face;
      const chars = Array.from(value);
      while (chars.length && ctx!.measureText(value).width > max) {
        chars.pop();
        value = chars.join("") + "…";
      }
    }
    ctx!.textAlign = align;
    ctx!.fillStyle = fill;
    ctx!.fillText(value, x, y);
  }
  const box = (x: number, y: number, width: number, height: number, fill: string | CanvasGradient) => {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, width, height);
  };
  const disc = (x: number, y: number, r: number, fill: string | CanvasGradient) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  };
  const star = (x: number, y: number, r: number, fill: string) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(0, -r);
    for (let i = 0; i < 4; i++) {
      ctx.quadraticCurveTo(0, 0, r, 0);
      ctx.rotate(Math.PI / 2);
    }
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();
  };
  const art = (x: number, y: number, width: number, height: number) => {
    if (photo && placement && !placement.tiny) {
      const { w, h, x: dx, y: dy } = placement;
      // A film matte keeps landscape group shots intact instead of zooming
      // a cropped center into the portrait poster.
      const matte = ctx.createLinearGradient(x, y, x + width, y + height);
      matte.addColorStop(0, ink);
      matte.addColorStop(.53, pop);
      matte.addColorStop(1, ink);
      box(x, y, width, height, matte);
      if (dy > 36 && height - dy - h > 36) {
        for (let i = 0; i < 24; i++) {
          const left = x + Math.round((i + .25) * width / 24);
          box(left, y + dy - 25, width / 48, 13, "#ffffff80");
          box(left, y + dy + h + 12, width / 48, 13, "#ffffff80");
        }
      }
      ctx.drawImage(photo, x + dx, y + dy, w, h);
      return;
    }
    const bg = ctx.createLinearGradient(x, y, x + width, y + height);
    bg.addColorStop(0, pop);
    bg.addColorStop(.55, violet ? "#be91ff" : "#ff9a66");
    bg.addColorStop(1, pop);
    box(x, y, width, height, bg);
    const cx = x + width / 2, cy = y + height * .49, r = Math.min(width, height) * .435;
    const grooves = ctx.createConicGradient(-1, cx, cy);
    ["#151224","#665f80","#13121e","#080815","#35324b","#10101c","#66627b","#16152a","#151224"]
      .forEach((v, i) => grooves.addColorStop(i / 8, v));
    disc(cx, cy + 10, r, ink);
    disc(cx, cy, r, grooves);
    for (let i = 1; i < 63; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * (1 - i / 100), 0, 2 * Math.PI);
      ctx.strokeStyle = i % 13 ? "#ffffff1a" : "#0009";
      ctx.lineWidth = i % 13 ? 1 : 4;
      ctx.stroke();
    }
    disc(cx, cy, r * .36, accent);
    if (photo && placement) {
      // Tiny profile pictures become an inset on a record, never a stretched background.
      const scale = Math.min(1, r * 1.08 / Math.max(placement.w, placement.h));
      const pw = Math.floor(placement.w * scale), ph = Math.floor(placement.h * scale);
      const left = Math.round(cx - pw / 2), top = Math.round(cy - ph / 2);
      box(left - 8, top - 8, pw + 16, ph + 16, paper);
      ctx.drawImage(photo, left, top, pw, ph);
    } else {
      star(cx, cy, r * .35, ink);
      disc(cx, cy, r * .038, paper);
    }
    star(cx + r * .75, cy - r * .65, r * .22, paper);
    star(cx - r * .8, cy + r * .38, r * .12, paper);
  };
  const metrics = [
    [String(data.monthlyCount), "시청 영상", "편"],
    [data.monthlyMinutes ? "약 " + data.monthlyMinutes : "1분 미만", "시청 시간", data.monthlyMinutes ? "분" : ""],
    [String(data.activeDays), "감상한 날", "일"],
  ];
  const stats = (left: number, y: number, fg: string, label: string, size: number) => {
    const unit = (w - 2 * left) / 3;
    metrics.forEach(([v, name, suffix], i) => {
      const x = left + unit * (i + .5);
      text(name, x, y, size * .48, label, unit - 20, "center");
      text(v + suffix, x, y + size * 1.32, size, fg, unit - 18, "center");
      if (i) box(x - unit / 2, y - 20, 2, size * 1.75, label);
    });
  };
  if (story) {
    box(0, 0, w, h, ink);
    art(0, 0, w, 1090);
    const fade = ctx.createLinearGradient(0, 0, 0, 1090);
    fade.addColorStop(0, "#000b");
    fade.addColorStop(.25, "#0000");
    fade.addColorStop(.56, "#0000");
    fade.addColorStop(.85, ink + "df");
    fade.addColorStop(1, ink);
    box(0, 0, w, 1090, fade);
    star(96, 104, 44, accent);
    text("MONTHLY WRAPPED", 155, 118, 39, "#fff", 510, "left", mono);
    text(stamp, 1005, 118, 40, "#fff", 320, "right", mono);
    box(75, 157, 930, 2, "#ffffff99");
    ctx.save();
    ctx.translate(536, 915);
    ctx.rotate(-.105);
    ctx.beginPath();
    ctx.ellipse(0, -30, 472, 119, -.06, 0, Math.PI * 2);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.stroke();
    text("On Repeat", 0, 16, 178, accent, 875, "center", 'Georgia, "Times New Roman", serif', "italic bold");
    star(417, -114, 56, accent);
    ctx.restore();
    text(title, 540, 1200, 134, "#fff", 944, "center");
    text(lead ? "최애 1위   /   " + lead.count + "편" : data.peakPeriod + "에 가장 많이 봤어요", 540, 1275, 40, accent, 920, "center");
    box(75, 1344, 930, 2, "#ffffff66");
    stats(75, 1424, "#fff", "#e2d7ef", 65);
    box(75, 1564, 930, 2, "#ffffff66");
    const others = data.topPersons.slice(1, 3);
    if (!others.length) {
      text(data.badges[0] || "나만의 플레이리스트", 540, 1695, 56, "#fff", 930, "center");
    }
    others.forEach((p, i) => {
      const y = (others.length === 1 ? 1690 : 1650) + i * 72;
      text("0" + (i + 2), 76, y, 41, accent, 85, "left", mono);
      text(p.name, 180, y, 43, "#fff", 635);
      text(p.count + "편", 1004, y, 38, "#fff", 175, "right");
    });
    star(98, 1820, 35, accent);
    text(signature, 152, 1833, 36, accent, 540, "left", mono);
    text(data.peakPeriod + " 감상파", 1004, 1833, 35, accent, 295, "right");
  } else {
    box(0, 0, w, h, pop);
    box(36, 36, 828, 1328, paper);
    text("ALL ACCESS", 78, 125, 68, pop, 507);
    text(stamp, 822, 122, 36, ink, 225, "right", mono);
    box(78, 153, 744, 4, ink);
    art(78, 184, 744, 588);
    ctx.save();
    ctx.translate(719, 740);
    ctx.rotate(-.17);
    box(-113, -48, 226, 96, accent);
    text("VIP ★", 0, 21, 61, ink, 192, "center", mono);
    ctx.restore();
    text(title, 78, 896, 99, ink, 744);
    text(lead ? "HEADLINER    /    최애 1위  ·  " + lead.count + "편" : "MY MONTHLY WRAPPED", 78, 953, 32, pop, 744, "left", mono);
    for (let x = 80; x < 820; x += 24) box(x, 994, 14, 3, ink);
    [36,864].forEach(x => disc(x, 995, 31, pop));
    stats(78, 1060, ink, pop, 50);
    box(78, 1169, 744, 3, ink);
    text(signature, 78, 1236, 30, ink, 445, "left", mono);
    text("ADMIT ONE", 822, 1236, 30, ink, 250, "right", mono);
    for (let x = 78; x < 815; x += 12) box(x, 1260, 3 + (x * x % 7), 58, ink);
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw Error("PNG export failed");
  return { blob, photoSize: photo ? photo.naturalWidth + " × " + photo.naturalHeight : null,
    inset: !!placement?.tiny };
}
