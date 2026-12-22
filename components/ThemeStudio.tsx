"use client";

import { useState } from "react";
import Icon from "@/components/Icon";
import { ACCENTS, THEMES, DEFAULT_THEME } from "@/lib/ui-theme";
import { useUiTheme } from "@/lib/use-ui-theme";

export function BrandTitle() {
  const { theme } = useUiTheme();
  const title = theme.customBrandTitle.trim();
  if (title) return <span className="brand-name brand-name-custom" title={title}>{title}</span>;
  return <span className="brand-name">미디어<span className="brand-accent">아카이브</span></span>;
}

export default function ThemeStudio() {
  const { theme, update } = useUiTheme();
  const [showAll, setShowAll] = useState(false);
  return (
    <section className="card theme-studio" id="theme-studio" aria-labelledby="theme-title">
      <div className="card-header">
        <div>
          <h2 className="card-title" id="theme-title"><Icon name="sparkles" size={18} /> 화면 꾸미기</h2>
          <p className="card-desc">이 브라우저에서 테마, 강조색과 상단 이름을 바로 바꿀 수 있어요.</p>
        </div>
      </div>
      <div className="card-body">
        <fieldset className="theme-options theme-gallery">
          <legend className="field-label">테마</legend>
          {THEMES.filter(option => showAll || option.value === theme.themeMode).map(option => (
            <label className="theme-option" key={option.value}>
              <input type="radio" name="theme-mode" checked={theme.themeMode === option.value} onChange={() => update({ themeMode: option.value })} />
              <span className="theme-sample" style={{ background: option.preview }} />
              <span>{option.label}<small>{option.description}</small></span>
            </label>
          ))}
          <button type="button" className="btn btn-secondary theme-more" aria-expanded={showAll} onClick={() => setShowAll(v => !v)}>
            {showAll ? "테마 접기" : `다른 테마 ${THEMES.length - 1}개 보기`}
            <Icon name={showAll ? "chevronUp" : "chevronDown"} size={15} />
          </button>
        </fieldset>
        <fieldset className="theme-options">
          <legend className="field-label">최애 컬러</legend>
          <button type="button" className="theme-option" aria-pressed={theme.autoAccent} onClick={() => update({ autoAccent: true })}>테마 기본색</button>
          {ACCENTS.map(([label, hex]) => (
            <button type="button" key={hex} className="theme-swatch" aria-label={label} title={label} aria-pressed={!theme.autoAccent && theme.accentHex === hex} onClick={() => update({ accentHex: hex })}>
              <span style={{ background: hex }} />
            </button>
          ))}
          <label className="theme-custom-color">직접 선택 <input type="color" value={theme.accentHex} onChange={e => update({ accentHex: e.target.value })} /></label>
        </fieldset>
        <label className="field">
          <span className="field-label">상단에 표시할 이름</span>
          <input className="input-field" value={theme.customBrandTitle} maxLength={28} placeholder="미디어 아카이브" onChange={e => update({ customBrandTitle: e.target.value })} />
        </label>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => update(DEFAULT_THEME)}>기본값으로 돌리기</button>
      </div>
    </section>
  );
}
