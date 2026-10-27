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


if __name__ == "__main__":
    unittest.main()
