"""Local MMS forced alignment of supplied lyrics. Audio and lyrics never leave the PC."""
import argparse
import json
import bisect
import math
import os
import re
import sys
import wave
from pathlib import Path

VOCAL_CHECKPOINT = "955717e8-8726e21a.th"
VOCAL_URL = "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/" + VOCAL_CHECKPOINT
PHONES = dict(zip(
    "AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH".split(),
    "a ae a o au ai b ch d dh e er ei f g h i i j k l m n ng o oi p r s sh t th u u v w y z zh".split()))


def pronunciation_variants(lines):
    """Only analysis text changes; original line indexes and displayed text stay intact."""
    try:
        import cmudict
        dictionary = cmudict.dict()
    except ImportError:
        return [lines]
    def phonetic(match):
        choices = dictionary.get(match.group().lower())
        return "".join(PHONES[re.sub(r"\d", "", phone)] for phone in choices[0]) if choices else match.group()
    spoken = [re.sub(r"[A-Za-z]+(?:'[A-Za-z]+)?", phonetic, line) for line in lines]
    # Sung English can omit a final vowel-following r; compare both pronunciations acoustically.
    soft_r = [re.sub(r"(?<=[aeiou])r\b", "", line) for line in spoken]
    return [list(value) for value in dict.fromkeys(tuple(value) for value in [lines, spoken, soft_r])]


def reliable(line):
    return line["score"] >= .12 and line["coverage"] >= .25 and 0 < line["end"] - line["start"] <= 45


def fits_between(line, known):
    earlier = [value for index, value in known.items() if index < line["index"]]
    later = [value for index, value in known.items() if index > line["index"]]
    return (not earlier or line["start"] >= max(earlier, key=lambda value: value["index"])["end"]) and (
        not later or line["end"] <= min(later, key=lambda value: value["index"])["start"])


def refine_alignment(lines, candidates, variants, align_segment, duration, anchors=None):
    """Retry short gaps with adjacent lyric context and enforce source-line order."""
    best = {line["index"]: dict(line) for line in (anchors or [])}
    locked = set(best)
    for line in candidates:
        if line["index"] not in best and reliable(line) and fits_between(line, best):
            best[line["index"]] = line
    for variant in variants[1:]:
        for line in align_segment(variant, 0, duration):
            if line["index"] not in best and reliable(line) and fits_between(line, best):
                best[line["index"]] = line
    for _ in range(2):
        before = len(best)
        boundaries = [-1, *sorted(best), len(lines)]
        for previous, following in zip(boundaries, boundaries[1:]):
            if following <= previous + 1:
                continue
            left, right = max(0, previous), min(len(lines), following + 1)
            start = max(0, best[previous]["start"] - .7) if previous >= 0 else 0
            end = min(duration, best[following]["end"] + .7) if following < len(lines) else duration
            if end - start > 65 or end - start < .1:
                continue
            for variant in variants:
                for found in align_segment(variant[left:right], start, end):
                    line = {**found, "index": found["index"] + left}
                    if previous < line["index"] < following and reliable(line) and fits_between(line, best):
                        if line["index"] not in best or line["score"] > best[line["index"]]["score"]:
                            best[line["index"]] = line
        if len(best) == before:
            break
    # Locked retry anchors are preserved by the server, never reported as fresh acoustic matches.
    output = {line["index"]: line for line in candidates if line["index"] not in locked and not reliable(line)}
    output.update({index: line for index, line in best.items() if index not in locked})
    return sorted(output.values(), key=lambda line: line["index"])


def validate_anchors(values, count, duration):
    if not isinstance(values, list) or len(values) > count:
        raise ValueError("유지할 가사 시간 정보를 확인해 주세요.")
    previous_index, previous_end = -1, 0
    for value in values:
        if not isinstance(value, dict) or type(value.get("index")) is not int or not previous_index < value["index"] < count:
            raise ValueError("유지할 가사의 순서를 확인해 주세요.")
        start, end = value.get("start"), value.get("end")
        if not all(type(number) in (int, float) and math.isfinite(number) for number in [start, end]) or not previous_end <= start < end <= duration:
            raise ValueError("유지할 가사의 시간을 확인해 주세요.")
        previous_index, previous_end = value["index"], end
    return values


def vocal_audio(filename, checkpoint):
    import torch
    import soundfile as sf
    from torchaudio.functional import resample
    from demucs.states import load_model
    from demucs.apply import apply_model
    # The pinned, locally installed model is trusted; runtime never downloads a model.
    model = load_model(torch.load(checkpoint, map_location="cpu", weights_only=False)).eval()
    sound, rate = sf.read(filename, dtype="float32", always_2d=True)
    mix = resample(torch.from_numpy(sound.T.copy()), rate, model.samplerate)
    if mix.shape[0] == 1:
        mix = mix.repeat(2, 1)
    mix = mix[:2]
    reference = mix.mean(0)
    mean, std = reference.mean(), reference.std().clamp_min(1e-6)
    with torch.inference_mode():
        sources = apply_model(model, ((mix - mean) / std)[None], shifts=0, progress=False)[0] * std + mean
        vocal = sources[model.sources.index("vocals")].mean(0)
        return resample(vocal, model.samplerate, 16000).numpy()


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
    if args.download_vocals:
        model_dir.mkdir(parents=True, exist_ok=True)
        if not (model_dir / VOCAL_CHECKPOINT).is_file():
            torch.hub.download_url_to_file(VOCAL_URL, str(model_dir / VOCAL_CHECKPOINT), hash_prefix="8726e21a")
        return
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
    romanizer = Uroman()
    variants = pronunciation_variants(lines)
    words, _ = romanize_lines(lines, romanizer)
    target = MMS_FA.get_tokenizer()(words)
    if len(sound) / 320 * sum(map(len, target)) > 32000000:
        raise ValueError("가사 또는 영상이 너무 깁니다. 한 곡이 담긴 영상으로 분석해 주세요.")
    # Stored media length can be rounded slightly above the decoded audio length.
    anchors = validate_anchors(request.get("anchors", []), len(lines), float(request["duration"]))
    vocals_available = request.get("vocals") is True and (model_dir / VOCAL_CHECKPOINT).is_file() and bool(request.get("sourceAudio"))

    def report(progress, stage):
        print(json.dumps({"progress": progress, "stage": stage}), flush=True)

    def process(audio, initial_progress, span):
        emissions, times = [], []
        # Compute features once and reuse them for pronunciation and short-context retries.
        with torch.inference_mode():
            for start in range(0, len(audio), 24 * rate):
                left, right = max(0, start - rate), min(len(audio), start + 25 * rate)
                emission, _ = model(torch.from_numpy(audio[left:right]).unsqueeze(0))
                frame_times = left / rate + (np.arange(emission.shape[1]) * 320 + 200) / rate
                keep = (frame_times >= start / rate) & (frame_times < min(len(audio), start + 24 * rate) / rate)
                emissions.append(emission[0, keep].cpu())
                times.extend(float(value) for value in frame_times[keep])
                report(initial_progress + min(1, right / len(audio)) * span, "노래의 음성과 발음을 분석하고 있습니다.")
        emission = torch.cat(emissions)

        def segment(text, start, end):
            lo, hi = bisect.bisect_left(times, start), bisect.bisect_left(times, end)
            words, indexes = romanize_lines(text, romanizer)
            target = MMS_FA.get_tokenizer()(words)
            if hi - lo < sum(map(len, target)) * 2 or len(words) <= 2:
                return []
            groups = MMS_FA.get_aligner()(emission[lo:hi], target)
            return aligned_lines(text, indexes, groups, times[lo:hi], duration)
        return segment

    segment = process(sound, 0, .4 if vocals_available else .85)
    baseline = segment(lines, 0, duration)
    report(.42 if vocals_available else .9, "반복 후렴과 누락 구간을 앞뒤 가사와 대조하고 있습니다.")
    result = refine_alignment(lines, baseline, variants, segment, duration, anchors)
    vocal_used, vocal_failed = False, False
    if vocals_available and (sum(reliable(line) for line in result) + len(anchors)) < len(lines) * .9:
        report(.45, "반주를 줄여 보컬을 분리하고 있습니다. 곡 길이에 따라 시간이 걸릴 수 있습니다.")
        try:
            vocal = vocal_audio(request["sourceAudio"], model_dir / VOCAL_CHECKPOINT)
            segment = process(vocal[:int(duration * rate)], .5, .4)
            known = sorted([*anchors, *(line for line in result if reliable(line))], key=lambda line: line["index"])
            recovered = refine_alignment(lines, segment(lines, 0, duration), variants, segment, duration, known)
            combined = {line["index"]: line for line in result}
            for line in recovered:
                if reliable(line):
                    combined[line["index"]] = line
            result = sorted(combined.values(), key=lambda line: line["index"])
            vocal_used = True
        except (ImportError, OSError, RuntimeError, ValueError, MemoryError):
            # Optional separation failure must not discard the original-audio result.
            vocal_failed = True
    Path(args.output).write_text(json.dumps({"lines": result, "vocalUsed": vocal_used, "vocalFailed": vocal_failed}, allow_nan=False), encoding="utf-8")
    print(json.dumps({"progress": 1}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--input")
    parser.add_argument("--output")
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--download-vocals", action="store_true")
    args = parser.parse_args()
    if not (args.download or args.download_vocals) and (not args.input or not args.output):
        parser.error("--input and --output are required")
    try:
        align(args)
    except Exception as error:
        # Diagnostics remain on the server; no local paths or raw lyrics are sent through the API.
        print(str(error), file=sys.stderr)
        sys.exit(1)
