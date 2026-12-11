"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { A2uiSurface, type ReactCatalogComponent } from "@a2ui/react/v0_9";
import { MessageProcessor, type A2uiMessage, type ActionPayload, type SurfaceModel } from "@a2ui/web_core/v0_9";
import Icon from "@/components/Icon";
import { curatorCatalog } from "@/components/a2ui/catalog";
import { CURATOR_SURFACE_ID, type CuratorMode } from "@/lib/a2ui/schema";
import {
  curatorHistoryKey,
  parseCuratorHistory,
  recordCuratorHistory,
  removeCuratorHistoryItem,
  type CuratorHistoryItem,
} from "@/lib/a2ui/history";
import {
  CURATOR_SNAPSHOT_STORAGE_KEY,
  mergeReplayMessages,
  parseCuratorSnapshot,
  type CuratorActionLogEntry,
  type SavedCuratorSnapshot,
} from "@/lib/a2ui/snapshot";
import styles from "./AssistantWorkspace.module.css";

interface AssistantWorkspaceProps {
  examples: string[];
  geminiConfigured: boolean;
  isLoggedIn: boolean;
  sessionKey: string;
}

export default function AssistantWorkspace({ examples, geminiConfigured, isLoggedIn, sessionKey }: AssistantWorkspaceProps) {
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState("");
  const [surface, setSurface] = useState<SurfaceModel<ReactCatalogComponent> | null>(null);
  const [protocolLog, setProtocolLog] = useState<A2uiMessage[]>([]);
  const [actionLog, setActionLog] = useState<CuratorActionLogEntry[]>([]);
  const [history, setHistory] = useState<CuratorHistoryItem[]>([]);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const processorRef = useRef<MessageProcessor<ReactCatalogComponent> | null>(null);
  const actionHandlerRef = useRef<(action: ActionPayload) => Promise<void>>(async () => {});
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const replayMessagesRef = useRef<A2uiMessage[]>([]);
  const promptRef = useRef("");
  const protocolLogRef = useRef<A2uiMessage[]>([]);
  const actionLogRef = useRef<CuratorActionLogEntry[]>([]);
  const historyRef = useRef<CuratorHistoryItem[]>([]);

  const persistHistory = useCallback((next: CuratorHistoryItem[]) => {
    historyRef.current = next;
    setHistory(next);
    if (typeof window === "undefined") return;
    try {
      const storageKey = curatorHistoryKey(sessionKey);
      if (next.length === 0) {
        window.localStorage.removeItem(storageKey);
      } else {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      }
    } catch {
      // localStorage 접근 제한 시 조용히 무시
    }
  }, [sessionKey]);

  const persistSnapshot = useCallback((scrollY?: number) => {
    if (typeof window === "undefined" || replayMessagesRef.current.length === 0) return;
    const snapshot: SavedCuratorSnapshot = {
      version: 1,
      sessionKey,
      prompt: promptRef.current,
      replayMessages: replayMessagesRef.current,
      protocolLog: protocolLogRef.current,
      actionLog: actionLogRef.current,
      ...(typeof scrollY === "number" && Number.isFinite(scrollY) && scrollY >= 0 ? { scrollY } : {}),
    };
    try {
      window.sessionStorage.setItem(CURATOR_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // sessionStorage 용량 초과나 비공개 브라우징 제한 시 조용히 무시
    }
  }, [sessionKey]);

  const applyServerMessages = useCallback((messages: A2uiMessage[], activePrompt?: string) => {
    const proc = processorRef.current;
    if (!proc || messages.length === 0) return;

    if (typeof activePrompt === "string") {
      promptRef.current = activePrompt;
    }

    // 이미 CURATOR_SURFACE_ID가 만들어진 상태라면 중복 createSurface 대신 컴포넌트/데이터만 갱신
    const existingSurface = proc.getSurface(CURATOR_SURFACE_ID);
    const filtered = existingSurface
      ? messages.filter(m => !("createSurface" in m))
      : messages;

    const errors = proc.processMessagesWithErrors(filtered);
    if (errors.length > 0) {
      setError(`A2UI 메시지 검증 오류(${errors.length}건): ${JSON.stringify(errors[0])}`);
      return;
    }

    if (!existingSurface) {
      const next = proc.getSurface(CURATOR_SURFACE_ID);
      if (next) setSurface(next);
    }

    const nextLog = [...filtered, ...protocolLogRef.current].slice(0, 24);
    protocolLogRef.current = nextLog;
    setProtocolLog(nextLog);

    replayMessagesRef.current = mergeReplayMessages(replayMessagesRef.current, messages, CURATOR_SURFACE_ID);
    persistSnapshot();
  }, [persistSnapshot]);

  const handleAction = useCallback(async (action: ActionPayload) => {
    setError("");
    const nextActions = [
      {
        timestamp: action.timestamp,
        name: action.name,
        context: action.context,
      },
      ...actionLogRef.current,
    ].slice(0, 12);
    actionLogRef.current = nextActions;
    setActionLog(nextActions);

    const isMutation = action.name === "create_playlist";
    let seq = 0;
    let signal: AbortSignal | undefined;

    if (isMutation) {
      setMutating(true);
    } else {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      signal = controller.signal;
      seq = ++requestSeqRef.current;
      setLoading(true);
    }

    try {
      const response = await fetch("/api/assistant/a2ui", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "action",
          surfaceId: action.surfaceId || CURATOR_SURFACE_ID,
          action: {
            name: action.name,
            context: action.context,
          },
        }),
        ...(signal ? { signal } : {}),
      });
      const payload = await response.json() as { error?: string; messages?: A2uiMessage[] };
      if (!isMutation && seq !== requestSeqRef.current) return;
      if (!response.ok) {
        setError(payload.error ?? "요청을 처리하지 못했습니다.");
        return;
      }
      if (Array.isArray(payload.messages)) {
        const actionPrompt = typeof action.context.prompt === "string" ? action.context.prompt : undefined;
        applyServerMessages(payload.messages, actionPrompt);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (isMutation || seq === requestSeqRef.current) {
        setError("네트워크 오류로 A2UI 액션을 처리하지 못했습니다.");
      }
    } finally {
      if (isMutation) {
        setMutating(false);
      } else if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [applyServerMessages]);

  useEffect(() => {
    actionHandlerRef.current = handleAction;
  }, [handleAction]);

  useEffect(() => {
    const proc = new MessageProcessor<ReactCatalogComponent>(
      [curatorCatalog],
      action => actionHandlerRef.current(action),
    );
    processorRef.current = proc;
    const subCreated = proc.onSurfaceCreated(created => setSurface(created));
    const subDeleted = proc.onSurfaceDeleted(() => setSurface(null));

    let restoreScrollFrame = 0;
    const restoreFrame = window.requestAnimationFrame(() => {
      try {
        const storedHistory = parseCuratorHistory(window.localStorage.getItem(curatorHistoryKey(sessionKey)));
        historyRef.current = storedHistory;
        setHistory(storedHistory);
      } catch {
        historyRef.current = [];
        setHistory([]);
      }

      let raw: string | null = null;
      try {
        raw = window.sessionStorage.getItem(CURATOR_SNAPSHOT_STORAGE_KEY);
      } catch {
        raw = null;
      }
      if (!raw) return;

      const snapshot = parseCuratorSnapshot(raw, sessionKey);
      if (!snapshot) {
        try {
          window.sessionStorage.removeItem(CURATOR_SNAPSHOT_STORAGE_KEY);
        } catch {}
        return;
      }

      const errors = proc.processMessagesWithErrors(snapshot.replayMessages);
      if (errors.length > 0) {
        try {
          window.sessionStorage.removeItem(CURATOR_SNAPSHOT_STORAGE_KEY);
        } catch {}
        return;
      }

      replayMessagesRef.current = snapshot.replayMessages;
      promptRef.current = snapshot.prompt;
      protocolLogRef.current = snapshot.protocolLog;
      actionLogRef.current = snapshot.actionLog;

      setPrompt(snapshot.prompt);
      setProtocolLog(snapshot.protocolLog);
      setActionLog(snapshot.actionLog);
      const restoredSurface = proc.getSurface(CURATOR_SURFACE_ID);
      if (restoredSurface) setSurface(restoredSurface);

      if (typeof snapshot.scrollY === "number" && snapshot.scrollY > 0) {
        const targetY = snapshot.scrollY;
        restoreScrollFrame = window.requestAnimationFrame(() => {
          window.scrollTo({ top: targetY, behavior: "auto" });
        });
      }
    });

    const saveScrollState = () => {
      if (replayMessagesRef.current.length > 0) {
        persistSnapshot(window.scrollY);
      }
    };
    window.addEventListener("pagehide", saveScrollState);

    return () => {
      window.cancelAnimationFrame(restoreFrame);
      window.cancelAnimationFrame(restoreScrollFrame);
      window.removeEventListener("pagehide", saveScrollState);
      saveScrollState();
      abortRef.current?.abort();
      subCreated.unsubscribe();
      subDeleted.unsubscribe();
      proc.dispose();
      if (processorRef.current === proc) processorRef.current = null;
    };
  }, [persistSnapshot, sessionKey]);

  const submitQuery = useCallback(async (queryText: string) => {
    const cleaned = queryText.trim();
    if (!cleaned || mutating) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;

    promptRef.current = cleaned;
    setPrompt(cleaned);
    setLoading(true);
    setError("");

    try {
      const hasSurface = Boolean(processorRef.current?.getSurface(CURATOR_SURFACE_ID));
      const response = await fetch("/api/assistant/a2ui", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "query",
          prompt: cleaned,
          surfaceId: CURATOR_SURFACE_ID,
          includeCreateSurface: !hasSurface,
        }),
        signal: controller.signal,
      });
      const payload = await response.json() as {
        error?: string;
        mode?: CuratorMode;
        total?: number;
        messages?: A2uiMessage[];
      };
      if (seq !== requestSeqRef.current) return;
      if (!response.ok) {
        setError(payload.error ?? "큐레이션 결과를 불러오지 못했습니다.");
        return;
      }
      if (Array.isArray(payload.messages)) {
        applyServerMessages(payload.messages, cleaned);
        persistHistory(
          recordCuratorHistory(historyRef.current, {
            prompt: cleaned,
            mode: payload.mode,
            total: payload.total,
          }),
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (seq === requestSeqRef.current) {
        setError("서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [applyServerMessages, mutating, persistHistory]);

  const handleReset = useCallback(() => {
    if (loading || mutating) return;
    abortRef.current?.abort();
    const proc = processorRef.current;
    if (proc?.getSurface(CURATOR_SURFACE_ID)) {
      proc.processMessagesWithErrors([{ version: "v0.9", deleteSurface: { surfaceId: CURATOR_SURFACE_ID } }]);
    }
    replayMessagesRef.current = [];
    promptRef.current = "";
    protocolLogRef.current = [];
    actionLogRef.current = [];
    try {
      window.sessionStorage.removeItem(CURATOR_SNAPSHOT_STORAGE_KEY);
    } catch {}
    setSurface(null);
    setPrompt("");
    setError("");
    setProtocolLog([]);
    setActionLog([]);
  }, [loading, mutating]);

  const handleDeleteHistoryItem = (id: string) => {
    persistHistory(removeCuratorHistoryItem(historyRef.current, id));
  };

  const handleClearHistory = () => {
    persistHistory([]);
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuery(prompt);
  };

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <div className={styles.heroTop}>
          <div className={styles.heroBadgeRow}>
            <span className={styles.protocolPill}>A2UI v0.9</span>
            <span className={styles.engineStatus} data-configured={geminiConfigured ? "true" : "false"}>
              {geminiConfigured ? "Gemini + 로컬 폴백 활성" : "로컬 한국어 규칙 엔진 활성"}
            </span>
          </div>
          {!isLoggedIn && (
            <span className={styles.loginHint}>
              로그인하면 안 본 영상 필터와 재생목록 저장까지 사용할 수 있습니다.
            </span>
          )}
        </div>

        <h1 className={styles.title}>AI 큐레이터</h1>
        <p className={styles.subtitle}>
          원하는 분위기·인물·태그·화질이나 재생목록 조건을 자연어로 입력하면, 서버가 표준 A2UI v0.9 메시지로 카드·필터·재생목록 폼을 실시간 구성합니다.
        </p>

        <form className={styles.promptForm} onSubmit={handleFormSubmit}>
          <label className="sr-only" htmlFor="a2ui-prompt-input">자연어 검색 및 큐레이션 질의</label>
          <input
            id="a2ui-prompt-input"
            type="text"
            maxLength={400}
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            placeholder="예: 아직 안 본 4K 직캠 인기순으로 모아주고 플레이리스트 만들어줘"
            className={styles.promptInput}
            disabled={loading || mutating}
          />
          <div className={styles.promptActions}>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={loading || mutating || !prompt.trim()}
            >
              <Icon name="sparkles" size={16} />
              {loading ? "구성 중..." : mutating ? "저장 중..." : "UI 생성"}
            </button>
            {surface && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={loading || mutating}
                onClick={handleReset}
                title="현재 생성된 큐레이션 화면 지우기"
              >
                <Icon name="rotateCcw" size={15} />
                초기화
              </button>
            )}
          </div>
        </form>

        {examples.length > 0 && (
          <div className={styles.exampleRow} role="group" aria-label="추천 예시 질의">
            {examples.map(example => (
              <button
                key={example}
                type="button"
                className={styles.exampleChip}
                disabled={loading || mutating}
                onClick={() => void submitQuery(example)}
              >
                {example}
              </button>
            ))}
          </div>
        )}

        {history.length > 0 && (
          <div className={styles.historyBlock} aria-label="최근 질문 기록">
            <div className={styles.historyHead}>
              <span className={styles.historyTitle}>
                <Icon name="clock" size={13} />
                최근 질문 기록 ({history.length})
              </span>
              <button type="button" className={styles.historyClearBtn} onClick={handleClearHistory}>
                전체 삭제
              </button>
            </div>
            <div className={styles.historyList}>
              {history.map(item => (
                <div key={item.id} className={styles.historyChip}>
                  <button
                    type="button"
                    className={styles.historyPromptBtn}
                    disabled={loading || mutating}
                    onClick={() => void submitQuery(item.prompt)}
                  >
                    <span className={styles.historyPromptText}>{item.prompt}</span>
                    {item.mode === "lookbook" && <span className={styles.historyModeBadge}>룩북</span>}
                    <span className={styles.historyCount}>{item.total.toLocaleString()}건</span>
                  </button>
                  <button
                    type="button"
                    className={styles.historyDeleteBtn}
                    onClick={() => handleDeleteHistoryItem(item.id)}
                    aria-label={`${item.prompt} 기록 삭제`}
                    title="이 기록 삭제"
                  >
                    <Icon name="x" size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {error && (
        <div className={styles.errorBanner} role="alert">
          <Icon name="alertCircle" size={16} />
          <span>{error}</span>
        </div>
      )}

      {loading && !surface && (
        <div className={styles.loadingCard} role="status">
          <Icon name="sparkles" size={18} />
          <span>보관함 조건을 분석해 A2UI 서피스를 생성하고 있습니다...</span>
        </div>
      )}

      {surface ? (
        <section
          className={styles.surfaceWrap}
          aria-label="A2UI 생성 화면"
          aria-busy={loading || mutating}
          data-busy={loading || mutating ? "true" : undefined}
        >
          <A2uiSurface surface={surface} />
        </section>
      ) : !loading && (
        <section className={styles.emptyStage}>
          <Icon name="photoCards" size={28} />
          <h2>원하는 조건을 말로 입력해 보세요</h2>
          <p>
            위의 예시 칩을 누르거나 직접 문장을 입력하면, 내 보관함 데이터와 연결된 A2UI 컴포넌트가 바로 렌더링됩니다.
          </p>
        </section>
      )}

      <section className={styles.inspectorSection}>
        <button
          type="button"
          className={styles.inspectorToggle}
          aria-expanded={inspectorOpen}
          onClick={() => setInspectorOpen(v => !v)}
        >
          <span>
            <Icon name={inspectorOpen ? "chevronUp" : "chevronDown"} size={15} />
            A2UI 프로토콜 인스펙터 ({protocolLog.length} 메시지 · {actionLog.length} 액션)
          </span>
          <span className={styles.inspectorSub}>v0.9 JSON 확인</span>
        </button>

        {inspectorOpen && (
          <div className={styles.inspectorBody}>
            <div className={styles.inspectorPane}>
              <h3>발송된 User Actions</h3>
              <pre>{actionLog.length > 0 ? JSON.stringify(actionLog, null, 2) : "아직 실행된 액션이 없습니다."}</pre>
            </div>
            <div className={styles.inspectorPane}>
              <h3>수신된 A2UI Messages (최근 순)</h3>
              <pre>{protocolLog.length > 0 ? JSON.stringify(protocolLog, null, 2) : "질의를 실행하면 createSurface / updateComponents / updateDataModel 메시지가 표시됩니다."}</pre>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
