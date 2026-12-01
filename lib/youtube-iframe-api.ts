export interface YTPlayerInstance {
  destroy: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  setOption?: (module: string, option: string, value: unknown) => void;
  unloadModule?: (module: string) => void;
}

export interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      host?: string;
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
        onApiChange?: (event: { target: YTPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YTPlayerInstance;
  PlayerState?: {
    ENDED?: number;
    PLAYING?: number;
    PAUSED?: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export const YOUTUBE_IFRAME_API_SRC = "https://www.youtube.com/iframe_api";
const DEFAULT_LOAD_TIMEOUT_MS = 12_000;

export function clearYouTubeCaptions(player: YTPlayerInstance) {
  try {
    player.setOption?.("captions", "track", {});
    player.setOption?.("cc", "track", {});
    player.unloadModule?.("captions");
    player.unloadModule?.("cc");
  } catch {
    // 자막 모듈이 아직 없거나 비활성화된 경우 무시
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

/** 단위 테스트에서 싱글톤 로더 상태를 초기화하기 위한 헬퍼 */
export function _resetYouTubeIframeApiLoaderForTest() {
  ytApiPromise = null;
}

/**
 * YouTube IFrame API 스크립트를 한 번만 로드하고, 실패/타임아웃 시에는 실패한 `<script>` 태그와 캐시를 정리해
 * 이후 다른 YouTube 영상을 열 때 깨끗하게 재시도할 수 있게 한다.
 */
export function loadYouTubeIframeApi(timeoutMs = DEFAULT_LOAD_TIMEOUT_MS): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("YouTube IFrame API requires browser environment"));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    let settled = false;
    let scriptEl: HTMLScriptElement | null = null;
    const previousReady = window.onYouTubeIframeAPIReady;

    const cleanupFailure = (removeScript: boolean) => {
      ytApiPromise = null;
      if (removeScript && scriptEl) {
        try {
          scriptEl.remove();
        } catch {
          scriptEl.parentNode?.removeChild(scriptEl);
        }
      }
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanupFailure(true);
      reject(new Error("YouTube IFrame API load timed out"));
    }, timeoutMs);

    window.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        cleanupFailure(true);
        reject(new Error("YouTube IFrame API failed to initialize"));
      }
    };

    // 이전 시도에서 남아 있을 수 있는 미완성/실패 스크립트를 제거하고 새로 추가한다
    const stale = document.querySelector<HTMLScriptElement>(`script[src="${YOUTUBE_IFRAME_API_SRC}"]`);
    if (stale) {
      try {
        stale.remove();
      } catch {
        stale.parentNode?.removeChild(stale);
      }
    }

    const script = document.createElement("script");
    scriptEl = script;
    script.src = YOUTUBE_IFRAME_API_SRC;
    script.async = true;
    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanupFailure(true);
      reject(new Error("Failed to load YouTube IFrame API script"));
    };
    document.head.appendChild(script);
  });

  return ytApiPromise;
}
