import { open } from "node:fs/promises";

/**
 * Read on demand so seeking/cancelling cannot leave queued ReadStream events.
 * highWaterMark 0: 실제로 읽어 갈 때만 파일을 연다. 답하기 전에 끊긴 요청과 HEAD 요청은 본문을 읽지도 취소하지도 않아 미리 열면 닫히지 않는다
 */
export function fileResponseStream(filename: string, start = 0, end = Infinity): ReadableStream<Uint8Array> {
  let position = start;
  let stopped = false;
  let file: ReturnType<typeof open> | undefined;
  const close = async () => {
    stopped = true;
    if (file) {
      const pending = file;
      file = undefined;
      await pending.then(handle => handle.close(), () => {});
    }
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (stopped) return;
      try {
        file ??= open(filename, "r");
        const handle = await file;
        if (stopped) return;
        const length = Math.min(64 * 1024, end - position + 1);
        if (length <= 0) {
          controller.close();
          await close();
          return;
        }
        const buffer = new Uint8Array(length);
        const { bytesRead } = await handle.read(buffer, 0, length, position);
        if (stopped) return;
        if (bytesRead === 0) {
          controller.close();
          await close();
          return;
        }
        position += bytesRead;
        controller.enqueue(buffer.subarray(0, bytesRead));
      } catch (error) {
        if (!stopped) controller.error(error);
        await close();
      }
    },
    cancel: close,
  }, { highWaterMark: 0 });
}
