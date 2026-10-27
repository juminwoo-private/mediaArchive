"""Local MMS forced alignment of supplied lyrics. Audio and lyrics never leave the PC."""
import argparse
import json
import os
import re
import sys
import wave
from pathlib import Path


def romanize_lines(lines, romanizer):
    words, indexes = ["*"], [-1]
    for index, line in enumerate(lines):
        normalized = re.sub("[^a-z' ]", " ", romanizer.romanize_string(line).lower())
        for word in normalized.split():
            words.append(word)
            indexes.append(index)
    words.append("*")
    indexes.append(-1)
    return words, indexes


def aligned_lines(lines, indexes, groups, times, duration):
    result = []
    for index in range(len(lines)):
        spans = [span for owner, group in zip(indexes, groups) if owner == index for span in group]
        supported = [span for span in spans if span.score >= .1]
        if not supported:
            continue
        score = sum(span.score for span in spans) / len(spans)
        coverage = len(supported) / len(spans) if len(supported) >= min(4, len(spans)) else 0
        # Do not stretch a cue across a weak, forced prefix/suffix or a long instrumental gap.
        start = max(times[spans[0].start], times[supported[0].start] - .35)
        end = min(times[spans[-1].end - 1] + .02, times[supported[-1].end - 1] + .37, duration)
        result.append({"index": index, "start": round(float(start), 3), "end": round(float(end), 3),
                       "score": float(score), "coverage": coverage})
    return result


def align(args):
    import numpy as np
    import torch
    from torchaudio.pipelines import MMS_FA
    from uroman import Uroman

    torch.set_num_threads(max(1, min(4, (os.cpu_count() or 2) - 1)))
    model_dir = Path(args.model_dir)
    if not args.download and not (model_dir / "model.pt").is_file():
        raise ValueError("정밀 정렬 모델을 먼저 설치해 주세요.")
    model_dir.mkdir(parents=True, exist_ok=True)
    model = MMS_FA.get_model(dl_kwargs={"model_dir": str(model_dir), "progress": False}).eval()
    if args.download:
        return
    request = json.loads(Path(args.input).read_text(encoding="utf-8-sig"))
    lines = request.get("lines")
    if not isinstance(lines, list) or not lines or len(lines) > 2500 or any(not isinstance(line, str) for line in lines) or sum(map(len, lines)) > 100000:
        raise ValueError("정렬할 가사 원문을 확인해 주세요.")
    with wave.open(request["audio"], "rb") as audio:
        rate = audio.getframerate()
        if rate != 16000 or audio.getnchannels() != 1 or audio.getsampwidth() != 2 or not 0 < audio.getnframes() <= rate * 1201:
            raise ValueError("정밀 정렬에는 20분 이하의 16kHz 오디오가 필요합니다.")
        sound = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2").astype("float32") / 32768
    duration = min(len(sound) / rate, float(request["duration"]))
    words, indexes = romanize_lines(lines, Uroman())
    target = MMS_FA.get_tokenizer()(words)
    if len(sound) / 320 * sum(map(len, target)) > 32000000:
        raise ValueError("가사 또는 영상이 너무 깁니다. 한 곡이 담긴 영상으로 분석해 주세요.")
    emissions, times = [], []
    # Small overlapping windows bound RAM usage and avoid cutting syllables at chunk boundaries.
    with torch.inference_mode():
        for start in range(0, len(sound), 24 * rate):
            left, right = max(0, start - rate), min(len(sound), start + 25 * rate)
            emission, _ = model(torch.from_numpy(sound[left:right]).unsqueeze(0))
            frame_times = left / rate + (np.arange(emission.shape[1]) * 320 + 200) / rate
            keep = (frame_times >= start / rate) & (frame_times < min(len(sound), start + 24 * rate) / rate)
            emissions.append(emission[0, keep].cpu())
            times.extend(float(value) for value in frame_times[keep])
            print(json.dumps({"progress": min(1, right / len(sound)) * .9}), flush=True)
    emission = torch.cat(emissions)
    groups = MMS_FA.get_aligner()(emission, target)
    result = aligned_lines(lines, indexes, groups, times, duration)
    Path(args.output).write_text(json.dumps(result, allow_nan=False), encoding="utf-8")
    print(json.dumps({"progress": 1}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--input")
    parser.add_argument("--output")
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    if not args.download and (not args.input or not args.output):
        parser.error("--input and --output are required")
    try:
        align(args)
    except Exception as error:
        # Diagnostics remain on the server; no local paths or raw lyrics are sent through the API.
        print(str(error), file=sys.stderr)
        sys.exit(1)
