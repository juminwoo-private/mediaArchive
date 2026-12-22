"use client";

import { useState } from "react";
import { MIN_RECORDED_DATE, recordedDateError } from "@/lib/local-date";

/** 영상 추가·수정 화면의 촬영/공개 날짜 칸. 연도를 치는 동안(0002년…)에는 오류를 띄우지 않는다 */
export default function RecordedDateField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const [editing, setEditing] = useState(false);
  const error = editing ? "" : recordedDateError(value);
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>촬영 / 공개 날짜</label>
      <input
        id={id}
        type="date"
        min={MIN_RECORDED_DATE}
        className="input-field"
        value={value}
        onChange={e => onChange(e.target.value)}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && <p className="field-error" id={`${id}-error`} role="alert">{error}</p>}
    </div>
  );
}
