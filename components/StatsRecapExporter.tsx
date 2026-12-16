"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { makePoster, type PosterColor, type PosterStyle } from "@/lib/recap-poster";
import type { RecapData } from "@/lib/stats-recap";
import styles from "./StatsRecap.module.css";

type Preview = {
  file: File;
  url: string;
  photoSize: string | null;
  inset: boolean;
  canShare: boolean;
};

export default function StatsRecapExporter({ data }: { data: RecapData }) {
  const [style, setStyle] = useState<PosterStyle>("story");
  const [color, setColor] = useState<PosterColor>("violet");
  const [signed, setSigned] = useState(false);
  const [cover, setCover] = useState("auto");
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; data: RecapData; preview?: Preview }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const key = JSON.stringify([style, color, cover, signed, retry]);
  const current = result?.key === key && result.data === data ? result : null;
  const preview = current?.preview;
  const story = style === "story";

  useEffect(() => () => {
    if (cover.startsWith("blob:")) URL.revokeObjectURL(cover);
  }, [cover]);

  useEffect(() => {
    if (!data.monthlyCount) return;
    const controller = new AbortController();
    makePoster(data, style, color, cover, signed, controller.signal).then(({ blob, photoSize, inset }) => {
      if (controller.signal.aborted) return;
      const file = new File([blob], "wrapped-" + data.month + "-" + style + ".png", { type: blob.type });
      const url = URL.createObjectURL(file);
      const canShare = !!navigator.canShare?.({ files: [file] });
      setResult({ key, data, preview: { file, url, photoSize, inset, canShare } });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key, data });
    });
    return () => controller.abort();
  }, [data, key, style, color, cover, signed]);

  // Keep the previous file valid until its replacement is ready, even on rapid toggles.
  useEffect(() => () => {
    if (result?.preview) URL.revokeObjectURL(result.preview.url);
  }, [result]);

  async function share(file: File) {
    setMessage("");
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) setMessage("공유할 수 없어요. PNG로 저장한 뒤 공유해 주세요.");
    }
  }

  const image = preview && <Image alt="월간 랩드 미리보기" unoptimized src={preview.url}
    width={story ? 1080 : 900} height={story ? 1920 : 1400} />;
  return (
    <section className={styles.panel} aria-label="나의 월간 랩드">
      <div className={styles.head}><h2>나의 월간 랩드</h2><small>{story ? "1080 × 1920" : "900 × 1400"} PNG</small></div>
      {data.monthlyCount ? <>
        <div className={styles.editor} onChange={() => setMessage("")}>
          <button type="button" className={styles.preview} onClick={() => dialog.current?.showModal()} disabled={!preview}>
            {image}<span>{preview ? "크게 보기" : current ? "생성 실패" : "제작 중…"}</span>
          </button>
          <div className={styles.options}>
            <div className={styles.pair} role="group" aria-label="포스터 종류">
              <button aria-pressed={story} onClick={() => setStyle("story")}>스토리</button>
              <button aria-pressed={!story} onClick={() => setStyle("ticket")}>공연 티켓</button>
            </div>
            <div className={styles.pair} role="group" aria-label="포스터 색상">
              <button aria-pressed={color === "violet"} onClick={() => setColor("violet")}><i />보랏빛</button>
              <button aria-pressed={color === "sunset"} onClick={() => setColor("sunset")}><i />노을</button>
            </div>
            <select value={cover} aria-label="표지 이미지" onChange={e => setCover(e.target.value)}>
              <option value="auto">자동 표지</option>
              {data.covers.map((url, i) => <option key={url} value={url}>보관함 사진 {i + 1}</option>)}
              <option value="vinyl">레코드판</option>
              {cover.startsWith("blob:") && <option value={cover}>내 사진</option>}
            </select>
            <input hidden type="file" ref={input} accept="image/jpeg,image/png,image/webp" onChange={e => {
              const file = e.target.files?.[0];
              if (file) setCover(URL.createObjectURL(file));
              e.target.value = "";
            }} />
            <button className="btn btn-secondary" onClick={() => input.current?.click()}>사진 직접 선택</button>
            <label><input type="checkbox" checked={signed} onChange={e => setSigned(e.target.checked)} />계정명 표시</label>
          </div>
        </div>
        <div className={styles.actions}>
          {preview ? <>
            <a className="btn btn-primary" download={preview.file.name} href={preview.url}>PNG 저장</a>
            {preview.canShare && <button className="btn btn-secondary" onClick={() => share(preview.file)}>공유하기</button>}
          </> : <button className="btn btn-primary" disabled={!current} onClick={() => setRetry(retry + 1)}>
            {current ? "다시 만들기" : "이미지 만드는 중…"}
          </button>}
        </div>
        <p className={styles.note} role="status">
          {message || (current && !preview ? "이미지를 만들지 못했어요." :
            preview?.photoSize ? <>원본 {preview.photoSize}px · {preview.inset ? "작은 사진은 확대하지 않고 레코드판에 담았어요." : "사진 비율 유지"}</> :
            preview && cover !== "vinyl" ? "사용할 수 있는 사진이 없어 레코드판으로 만들었어요." :
            "직접 선택한 사진은 이 기기에서만 처리해요.")}
          {cover.startsWith("blob:") && preview?.photoSize && " 내 사진은 이 기기에서만 처리해요."}
          {data.hiddenExcluded && " 숨김 영상은 제외했어요."}
        </p>
        <dialog className={styles.dialog} aria-label="월간 랩드 크게 보기" ref={dialog}>
          {image}
          <button className="btn btn-secondary" onClick={() => dialog.current?.close()}>닫기</button>
        </dialog>
      </> : <p className={styles.empty}>{data.hiddenExcluded ? "숨김 영상을 제외하면 이번 달 기록이 없어요." : "이번 달 첫 영상을 보면 포스터를 만들 수 있어요."}</p>}
    </section>
  );
}
