"use client";

import { useRef, useState } from "react";
import Icon from "./Icon";
import type { RecapData } from "@/lib/stats-recap";
import styles from "./StatsRecap.module.css";

type Template = "story" | "receipt";

/** Local fonts and text only: exports work offline and never taint the canvas. */
export async function renderRecapCanvas(data: RecapData, template: Template) {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  const story = template === "story";
  canvas.width = story ? 1080 : 900;
  canvas.height = story ? 1920 : 1400;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이미지를 만들 수 없는 브라우저입니다.");
  const family = getComputedStyle(document.body).fontFamily || '"Malgun Gothic", sans-serif';
  const mono = `ui-monospace, Consolas, ${family}`;
  const ink = story ? "#f8f4ee" : "#23212b";
  const muted = story ? "#c7c2d3" : "#57515f";
  const left = story ? 84 : 78;
  const width = canvas.width - left * 2;
  ctx.fillStyle = story ? "#171320" : "#e7e1d6";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (story) {
    const glow = ctx.createRadialGradient(960, 100, 0, 960, 100, 1000);
    glow.addColorStop(0, "#5c254a"); glow.addColorStop(1, "#171320");
    ctx.fillStyle = glow; ctx.fillRect(0, 0, canvas.width, 1100);
  } else {
    ctx.fillStyle = "#fffdf6"; ctx.fillRect(38, 30, 824, 1330);
    // Small cut edges keep the receipt silhouette without an image asset.
    ctx.fillStyle = "#e7e1d6";
    for (let x = 38; x < 862; x += 28) {
      ctx.beginPath(); ctx.moveTo(x, 1360); ctx.lineTo(x + 14, 1347); ctx.lineTo(x + 28, 1360); ctx.fill();
    }
  }
  const text = (value: string, x: number, y: number, size: number, color = ink, weight = 500, max = width, font = family) => {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.fillStyle = color;
    let label = value;
    if (ctx.measureText(label).width > max) {
      const chars = Array.from(label);
      while (chars.length && ctx.measureText(`${chars.join("")}…`).width > max) chars.pop();
      label = `${chars.join("")}…`;
    }
    ctx.fillText(label, x, y);
  };
  const line = (y: number) => {
    ctx.strokeStyle = story ? "#65576c" : "#9e9588";
    ctx.setLineDash(story ? [] : [9, 9]);
    ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(canvas.width - left, y); ctx.stroke(); ctx.setLineDash([]);
  };
  text(story ? "MY MONTH / MEDIA ARCHIVE" : "MEDIA ARCHIVE / RECEIPT", left, story ? 140 : 110, story ? 28 : 24, muted, 500, width, mono);
  text(data.month.replace("-", " / "), left, story ? 250 : 190, story ? 68 : 46, ink, 800, width, mono);
  text(`${data.username}님의 취향 기록`, left, story ? 340 : 255, story ? 40 : 30, ink, 600);
  line(story ? 400 : 300);
  text("이번 달 모은 장면", left, story ? 490 : 365, story ? 32 : 28, muted);
  text(`${data.monthlyCount.toLocaleString()}편`, left, story ? 680 : 455, story ? 156 : 76, ink, 800);
  text(`연속 방문 ${data.streak}일`, left, story ? 780 : 525, story ? 38 : 30, ink, 600, width, story ? family : mono);
  text(`가장 많이 본 시간 · ${data.peakPeriod ?? "기록 없음"}`, left, story ? 845 : 580, story ? 30 : 26, muted);
  line(story ? 920 : 625);
  text("최애 TOP 3", left, story ? 1010 : 690, story ? 36 : 28, muted, 700);
  for (let i = 0; i < 3; i++) {
    const person = data.topPersons[i];
    const y = (story ? 1110 : 765) + i * (story ? 105 : 78);
    text(`0${i + 1}`, left, y, story ? 30 : 24, muted, 500, 70, mono);
    text(person?.name ?? "아직 발견하는 중", left + 85, y, story ? 40 : 30, ink, 600, width - 225);
    const count = person ? `${person.count}편` : "—";
    ctx.textAlign = "right";
    text(count, canvas.width - left, y, story ? 32 : 26, muted, 500, 130, mono);
    ctx.textAlign = "left";
  }
  line(story ? 1400 : 990);
  text("이번 달의 나", left, story ? 1490 : 1050, story ? 30 : 24, muted);
  data.badges.slice(0, 2).forEach((badge, i) => text(badge, left, (story ? 1570 : 1110) + i * (story ? 64 : 50), story ? 40 : 30, ink, 700));
  text(`발행 ${data.generatedDate}`, left, story ? 1790 : 1260, story ? 26 : 22, muted, 500, width, mono);
  text("다음 달에도, 좋아하는 장면에서 만나요.", left, story ? 1845 : 1300, story ? 28 : 23, muted);
  return canvas;
}

export default function StatsRecapExporter({ data }: { data: RecapData }) {
  const [busy, setBusy] = useState<Template | null>(null);
  const [message, setMessage] = useState("");
  const exporting = useRef(false);
  async function download(template: Template) {
    if (exporting.current || !data.monthlyCount) return;
    exporting.current = true; setBusy(template); setMessage("한글 폰트와 이미지를 준비하고 있어요…");
    try {
      const canvas = await renderRecapCanvas(data, template);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("이미지 저장에 실패했어요.")), "image/png"));
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `media-recap-${data.month}${template === "receipt" ? "-receipt" : ""}.png`;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setMessage("PNG 저장을 시작했어요. 다운로드 폴더를 확인해 주세요.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "이미지를 저장하지 못했어요. 다시 시도해 주세요.");
    } finally { exporting.current = false; setBusy(null); }
  }
  return (
    <section className={`card ${styles.recap}`} aria-labelledby="stats-recap-title">
      <div className={styles.heading}><h2 className="section-title" id="stats-recap-title">나의 월간 랩드</h2><span className={styles.eyebrow}>{data.month} / RECAP</span></div>
      <p className={styles.description}>{data.monthlyCount ? "좋아한 순간을 한 장에 담아 간직해요." : "이번 달 첫 영상을 보고 나만의 리포트를 만들어 보세요."}</p>
      <div className={styles.summary}>
        <div className={styles.metric}><span>이번 달 시청</span><strong>{data.monthlyCount}편</strong></div>
        <div className={styles.metric}><span>연속 방문</span><strong>{data.streak}일</strong></div>
        <div className={styles.metric}><span>나의 시청 시간대</span><strong>{data.peakPeriod ?? "기록 없음"}</strong></div>
      </div>
      {!!data.badges.length && <div className={styles.badges} aria-label="팬덤 칭호">{data.badges.map(badge => <span className={styles.badge} key={badge}>{badge}</span>)}</div>}
      <div className={styles.actions}>
        <button className="btn btn-primary" type="button" disabled={!data.monthlyCount || busy !== null} onClick={() => download("story")}><Icon name="download" size={16} />{busy === "story" ? "만드는 중…" : "9:16 스토리 PNG 저장"}</button>
        <button className="btn btn-secondary" type="button" disabled={!data.monthlyCount || busy !== null} onClick={() => download("receipt")}><Icon name="download" size={16} />{busy === "receipt" ? "만드는 중…" : "영수증 PNG 저장"}</button>
      </div>
      <p className={styles.status} role="status">{message || (!data.monthlyCount ? "이번 달 시청 기록이 생기면 저장할 수 있어요." : "스토리 1080 × 1920 · 영수증 900 × 1400")}</p>
    </section>
  );
}
