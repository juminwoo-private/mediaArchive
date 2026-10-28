import importlib.util
import unittest
from pathlib import Path
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location("lyrics_aligner", Path(__file__).resolve().parents[1] / "scripts/align-lyrics.py")
aligner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(aligner)


def span(start, end, score):
    return SimpleNamespace(start=start, end=end, score=score)


class LyricsAlignmentTests(unittest.TestCase):
    def test_multilingual_romanization_keeps_original_line_ownership(self):
        from uroman import Uroman
        words, indexes = aligner.romanize_lines(["퇴사할게요!", "It was a romantic day", "(너 너 이거 또 거짓말하네 음)"], Uroman())
        self.assertEqual(words[0], "*")
        self.assertEqual(words[-1], "*")
        self.assertEqual({owner for owner in indexes if owner >= 0}, {0, 1, 2})
        self.assertTrue(all(word.isascii() for word in words))
        self.assertIn("romantic", words)

    def test_weak_trailing_sound_does_not_extend_into_next_line(self):
        times = [index / 10 for index in range(100)]
        groups = [[span(10, 11, .8), span(11, 12, .7), span(12, 13, .9), span(13, 14, .6), span(30, 31, .001)]]
        result = aligner.aligned_lines(["가사"], [0], groups, times, 10)
        self.assertEqual(result[0]["start"], 1)
        self.assertLess(result[0]["end"], 2)
        self.assertEqual(result[0]["coverage"], .8)

    def test_no_supported_phonemes_produce_no_cue(self):
        result = aligner.aligned_lines(["무음"], [0], [[span(1, 2, .001), span(2, 3, .003)]], [0, .1, .2, .3], 1)
        self.assertEqual(result, [])

    def test_one_lucky_phoneme_does_not_qualify_a_whole_line(self):
        result = aligner.aligned_lines(["다른 가사"], [0], [[span(1, 2, .9), span(2, 3, .001), span(3, 4, .002), span(4, 5, .001)]], [i / 10 for i in range(6)], 1)
        self.assertEqual(result[0]["coverage"], 0)

    def test_english_pronunciation_variants_keep_original_words_and_line_count(self):
        original = ["I want more", "화나 화나"]
        variants = aligner.pronunciation_variants(original)
        self.assertEqual(variants[0], original)
        self.assertTrue(any("mor" in variant[0] for variant in variants[1:]))
        self.assertTrue(all(len(variant) == len(original) and variant[1] == original[1] for variant in variants))
        self.assertEqual(original[0], "I want more")

    def test_local_retry_uses_context_and_never_moves_or_overlaps_anchors(self):
        lines = ["More", "More", "More", "마지막"]
        anchors = [{"index": 0, "start": 1, "end": 2}, {"index": 3, "start": 8, "end": 10}]
        calls = []
        def segment(text, start, end):
            calls.append((text, start, end))
            return [{"index": 1, "start": 3, "end": 5, "score": .4, "coverage": .6},
                    {"index": 2, "start": 4, "end": 7, "score": .4, "coverage": .6}]
        result = aligner.refine_alignment(lines, [], [lines], segment, 12, anchors)
        self.assertEqual([line["index"] for line in result if aligner.reliable(line)], [1])
        self.assertEqual(calls[0][0], lines)
        self.assertLess(calls[0][1], anchors[0]["start"])
        self.assertGreater(calls[0][2], anchors[1]["end"])
        self.assertEqual(anchors[0]["start"], 1)

    def test_anchor_validation_rejects_unsorted_invalid_or_overlapping_ranges(self):
        for anchors in [[{"index": True, "start": 1, "end": 2}],
                        [{"index": 0, "start": float("nan"), "end": 2}],
                        [{"index": 1, "start": 1, "end": 4}, {"index": 2, "start": 3, "end": 6}]]:
            with self.assertRaises(ValueError):
                aligner.validate_anchors(anchors, 3, 10)


if __name__ == "__main__":
    unittest.main()
