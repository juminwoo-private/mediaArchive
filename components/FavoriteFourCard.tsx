"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Icon from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { loadCanvasFonts } from "@/lib/canvas-fonts";
import { displayTitle } from "@/lib/format-media";
import { getThumbnailSrc } from "@/lib/media-url";
import { useUiTheme } from "@/lib/use-ui-theme";
import { playTactileSound } from "@/lib/tactile-sound";
import styles from "./FavoriteFourCard.module.css";

export interface Fav4Candidate {
  id: string;
  title: string;
  thumbnailPath: string | null;
  personName: string | null;
}

interface Fav4Config {
  ids: string[];
  heading: string;
  bio: string;
}

const FAV4_EVENT = "media-fav4-change";

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith("media-fav4:")) listener();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(FAV4_EVENT, listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(FAV4_EVENT, listener);
  };
}

function readRaw(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export default function FavoriteFourCard({
  userId,
  username,
  candidates,
}: {
  userId: string;
  username: string;
  candidates: Fav4Candidate[];
}) {
  const toast = useToast();
  const { theme } = useUiTheme();
  const storageKey = `media-fav4:${userId}`;
  const raw = useSyncExternalStore(subscribe, () => readRaw(storageKey), () => "");
  const [editingSlot, setEditingSlot] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [headingDraft, setHeadingDraft] = useState<string | null>(null);
  const [bioDraft, setBioDraft] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const revokeTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    if (revokeTimerRef.current !== null) window.clearTimeout(revokeTimerRef.current);
  }, []);

  const defaultHeading = `${username}의 인생 무대 TOP 4`;
  const defaultIds = useMemo(() => candidates.slice(0, 4).map(c => c.id), [candidates]);
  const config: Fav4Config = useMemo(() => {
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<Fav4Config>;
        const validIds = Array.isArray(parsed.ids)
          ? parsed.ids.filter(id => candidates.some(c => c.id === id)).slice(0, 4)
          : [];
        return {
          ids: validIds.length ? validIds : defaultIds,
          heading: typeof parsed.heading === "string" && parsed.heading.trim() ? parsed.heading.slice(0, 28) : defaultHeading,
          bio: typeof parsed.bio === "string" ? parsed.bio.slice(0, 44) : "좋아하는 순간들을 모아 둔 나의 취향 명함",
        };
      } catch {}
    }
    return {
      ids: defaultIds,
      heading: defaultHeading,
      bio: "좋아하는 순간들을 모아 둔 나의 취향 명함",
    };
  }, [candidates, defaultHeading, defaultIds, raw]);

  const updateConfig = (next: Partial<Fav4Config>) => {
    const merged: Fav4Config = { ...config, ...next };
    try {
      localStorage.setItem(storageKey, JSON.stringify(merged));
      window.dispatchEvent(new Event(FAV4_EVENT));
    } catch {}
  };

  const scheduleDraftSave = (nextHeading: string | null, nextBio: string | null) => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      updateConfig({
        ...(nextHeading !== null && nextHeading.trim() ? { heading: nextHeading.slice(0, 28) } : {}),
        ...(nextBio !== null ? { bio: nextBio.slice(0, 44) } : {}),
      });
    }, 250);
  };

  if (!candidates.length) return null;

  const chosen = Array.from({ length: 4 }, (_, idx) => {
    const id = config.ids[idx] ?? candidates[idx % candidates.length]?.id;
    return candidates.find(c => c.id === id) ?? candidates[idx % candidates.length];
  });

  const exportCardPng = async () => {
    if (exporting) return;
    playTactileSound("shutter");
    setExporting(true);
    try {
      await loadCanvasFonts();
      const canvas = document.createElement("canvas");
      canvas.width = 960;
      canvas.height = 680;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("이미지를 만들 수 없는 브라우저입니다.");

      const family = getComputedStyle(document.body).fontFamily || '"Malgun Gothic", sans-serif';
      const mono = `ui-monospace, Consolas, ${family}`;

      const bg = ctx.createLinearGradient(0, 0, 960, 680);
      bg.addColorStop(0, "#15121e");
      bg.addColorStop(1, "#3d162c");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 960, 680);

      const glow = ctx.createRadialGradient(840, 80, 0, 840, 80, 520);
      glow.addColorStop(0, theme.accentHex);
      glow.addColorStop(1, "transparent");
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 960, 680);
      ctx.globalAlpha = 1;

      ctx.fillStyle = theme.accentHex;
      ctx.font = `700 18px ${mono}`;
      ctx.fillText("MEDIA ARCHIVE // FAVORITE 4 TASTE CARD", 54, 68);

      const activeHeading = (headingDraft !== null && headingDraft.trim() ? headingDraft : config.heading).slice(0, 26);
      const activeBio = (bioDraft !== null ? bioDraft : config.bio).slice(0, 42);

      ctx.fillStyle = "#ffffff";
      ctx.font = `800 36px ${family}`;
      ctx.fillText(activeHeading, 54, 122);

      const loadedThumbs = await Promise.all(
        chosen.map(item => {
          const src = getThumbnailSrc(item.id, item.thumbnailPath);
          if (!src || !src.startsWith("/")) return Promise.resolve<HTMLImageElement | null>(null);
          return new Promise<HTMLImageElement | null>(resolve => {
            const el = new window.Image();
            el.onload = () => resolve(el);
            el.onerror = () => resolve(null);
            el.src = src;
          });
        }),
      );

      for (let i = 0; i < 4; i++) {
        const item = chosen[i];
        const x = 54 + i * 218;
        const y = 166;
        const w = 198;
        const h = 290;

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 16);
        ctx.clip();

        const img = loadedThumbs[i];
        let drawn = false;
        if (img) {
          const imgRatio = img.width / img.height;
          const boxRatio = w / h;
          let sx = 0, sy = 0, sw = img.width, sh = img.height;
          if (imgRatio > boxRatio) { sw = img.height * boxRatio; sx = (img.width - sw) / 2; }
          else { sh = img.width / boxRatio; sy = (img.height - sh) / 2; }
          ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
          drawn = true;
        }
        if (!drawn) {
          ctx.fillStyle = "rgba(255,255,255,0.1)";
          ctx.fillRect(x, y, w, h);
        }

        const shade = ctx.createLinearGradient(0, y + 140, 0, y + h);
        shade.addColorStop(0, "transparent");
        shade.addColorStop(1, "rgba(10, 10, 16, 0.9)");
        ctx.fillStyle = shade;
        ctx.fillRect(x, y, w, h);

        ctx.fillStyle = theme.accentHex;
        ctx.font = `700 15px ${mono}`;
        ctx.fillText(`0${i + 1}`, x + 14, y + 30);

        ctx.fillStyle = "#ffffff";
        ctx.font = `700 17px ${family}`;
        const t = displayTitle(item.title);
        ctx.fillText(t.length > 13 ? `${t.slice(0, 12)}…` : t, x + 14, y + h - 38);
        if (item.personName) {
          ctx.fillStyle = "#d5cde2";
          ctx.font = `600 14px ${family}`;
          ctx.fillText(item.personName, x + 14, y + h - 16);
        }
        ctx.restore();
      }

      ctx.fillStyle = "#f4eff8";
      ctx.font = `600 22px ${family}`;
      ctx.fillText(activeBio, 54, 534);

      ctx.fillStyle = "#b8aec6";
      ctx.font = `500 16px ${mono}`;
      ctx.fillText(`CURATED BY ${username.toUpperCase()} · ARCHIVE PROFILE`, 54, 608);

      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(val => (val ? resolve(val) : reject(new Error("이미지 저장에 실패했어요."))), "image/png"),
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `taste-card-top4-${username}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      if (revokeTimerRef.current !== null) window.clearTimeout(revokeTimerRef.current);
      revokeTimerRef.current = window.setTimeout(() => {
        URL.revokeObjectURL(url);
        revokeTimerRef.current = null;
      }, 10_000);
      toast("취향 명함 PNG를 저장했어요.", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "명함을 만들지 못했어요.", "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className={`card ${styles.card}`} aria-labelledby="fav4-title">
      <div className={styles.head}>
        <div>
          <span className={styles.kicker}>PROFILE-AS-PORTFOLIO · TOP 4</span>
          <h2 className="section-title" id="fav4-title">나의 인생 무대 TOP 4 취향 명함</h2>
        </div>
        <button type="button" className="btn btn-primary btn-sm" disabled={exporting} onClick={() => void exportCardPng()}>
          <Icon name="download" size={15} />
          {exporting ? "만드는 중…" : "취향 명함 PNG 저장"}
        </button>
      </div>

      <div className={styles.board}>
        <div className={styles.inputs}>
          <input
            type="text"
            className={styles.titleInput}
            aria-label="취향 명함 제목"
            maxLength={28}
            value={headingDraft ?? config.heading}
            placeholder={defaultHeading}
            onChange={e => {
              const value = e.target.value;
              setHeadingDraft(value);
              scheduleDraftSave(value, bioDraft);
            }}
            onBlur={() => {
              if (saveTimerRef.current !== null) {
                window.clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
              }
              if (headingDraft !== null) {
                updateConfig({ heading: headingDraft.trim() ? headingDraft.slice(0, 28) : defaultHeading });
                setHeadingDraft(null);
              }
            }}
          />
          <input
            type="text"
            className={styles.bioInput}
            aria-label="입덕 포인트 한 줄 소개"
            maxLength={44}
            value={bioDraft ?? config.bio}
            onChange={e => {
              const value = e.target.value;
              setBioDraft(value);
              scheduleDraftSave(headingDraft, value);
            }}
            onBlur={() => {
              if (saveTimerRef.current !== null) {
                window.clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
              }
              if (bioDraft !== null) {
                updateConfig({ bio: bioDraft.slice(0, 44) });
                setBioDraft(null);
              }
            }}
          />
        </div>

        <div className={styles.slots}>
          {chosen.map((item, idx) => {
            const thumb = getThumbnailSrc(item.id, item.thumbnailPath);
            return (
              <button
                key={`${item.id}-${idx}`}
                type="button"
                className={styles.slot}
                aria-expanded={editingSlot === idx}
                onClick={() => {
                  playTactileSound("pop");
                  setEditingSlot(prev => (prev === idx ? null : idx));
                }}
              >
                {thumb && <Image src={thumb} alt="" fill unoptimized sizes="200px" />}
                <span className={styles.slotNo}>0{idx + 1}</span>
                <span className={styles.slotMeta}>
                  {item.personName && <small>{item.personName}</small>}
                  <strong>{displayTitle(item.title)}</strong>
                </span>
              </button>
            );
          })}
        </div>

        {editingSlot !== null && (
          <div className={styles.picker} role="region" aria-label={`${editingSlot + 1}번 자리 영상 고르기`}>
            <label>
              <span>{editingSlot + 1}번 자리에 넣을 무대</span>
              <select
                className="input-field"
                value={chosen[editingSlot]?.id ?? ""}
                onChange={e => {
                  const nextIds = chosen.map((c, i) => (i === editingSlot ? e.target.value : c.id));
                  updateConfig({ ids: nextIds });
                  setEditingSlot(null);
                }}
              >
                {candidates.map(c => (
                  <option key={c.id} value={c.id}>
                    {[c.personName, displayTitle(c.title)].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>
    </section>
  );
}
