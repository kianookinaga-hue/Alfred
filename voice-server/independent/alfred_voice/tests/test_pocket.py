"""Adapter tests with a protocol-only executable fixture, never genuine speech."""
from pathlib import Path
import tempfile
import struct
import unittest
import wave

from alfred_voice import pocket
from alfred_voice.engine import Reference, render


def wav(path, seconds=4, channels=1, rate=24000):
    with wave.open(str(path), "wb") as stream:
        stream.setparams((channels, 2, rate, 0, "NONE", "not compressed"))
        stream.writeframes(b"\x01\x00" * rate * channels * seconds)


class PocketTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.source = self.root / "Alfred reference.wav"
        wav(self.source)
        self.bin = self.root / "pocket-tts"
        # Synthetic PCM test fixture. Never represents neural synthesis or a voice.
        self.bin.write_text('''#!/usr/bin/env python3
import sys, wave
from pathlib import Path
assert sys.argv[1] == 'generate'
args = dict(zip(sys.argv[2::2], sys.argv[3::2]))
assert args['--language'] == 'english_2026-10'
assert Path(args['--voice']).name == 'voice.wav'
assert Path(args['--voice']).is_file()
with wave.open(args['--output-path'], 'wb') as w:
    w.setparams((1,2,24000,0,'NONE','not compressed'))
    w.writeframes(b'\\x01\\x00' * 24000)
''')
        self.bin.chmod(0o700)
        self.model = pocket.PocketEngine(str(self.bin))

    def tearDown(self):
        self.temp.cleanup()

    def test_reference_and_render(self):
        ref = pocket.reviewed_reference(self.source)
        out, meta = render(self.model, 'Good evening.', ref, mode='reference-only')
        self.assertEqual(meta['audio_seconds'], 1)
        self.assertTrue(out.startswith(b'RIFF'))

    def test_wrong_input_format(self):
        wav(self.source, channels=2)
        with self.assertRaises(ValueError):
            pocket.reviewed_reference(self.source)

    def test_short_input(self):
        wav(self.source, seconds=1)
        with self.assertRaises(ValueError):
            pocket.reviewed_reference(self.source)

    def test_reject_git_path(self):
        repo = self.root / 'repo'; repo.mkdir(); (repo / '.git').mkdir()
        wav(repo / 'ref.wav')
        with self.assertRaises(ValueError):
            pocket.reviewed_reference(repo / 'ref.wav')

    def test_no_fallback_on_failure(self):
        self.bin.write_text('#!/bin/sh\nexit 1\n')
        with self.assertRaises(RuntimeError):
            list(self.model.chunks('Hello.', Reference(self.source)))

    def test_invalid_generated_audio(self):
        wav(self.root / 'wrong.wav', rate=22050)
        with self.assertRaises(RuntimeError):
            pocket.decode_generated(self.root / 'wrong.wav')

    def test_float_wav_conversion_and_nonfinite_rejection(self):
        target = self.root / "float.wav"
        def write_float(v):
            data = struct.pack("<f", v) * 24000
            chunk = b"fmt " + struct.pack("<IHHIIHH", 16, 3, 1, 24000, 96000, 4, 32)
            chunk += b"data" + struct.pack("<I", len(data)) + data
            target.write_bytes(b"RIFF" + struct.pack("<I", len(chunk) + 4) + b"WAVE" + chunk)
        write_float(0.5)
        self.assertEqual(len(pocket.decode_generated(target)), 48000)
        write_float(float("nan"))
        with self.assertRaises(RuntimeError):
            pocket.decode_generated(target)

    def test_missing_model(self):
        with self.assertRaises(RuntimeError):
            pocket.PocketEngine('/does-not-exist/pocket-tts')

    def test_control_tokens_and_streaming_rejected(self):
        ref = Reference(self.source)
        with self.assertRaises(ValueError):
            list(self.model.chunks('<|invalid|>', ref))
        with self.assertRaises(ValueError):
            list(self.model.chunks('Hello.', ref, stream=True))

    def test_custom_line_and_private_output(self):
        target = self.root / 'generated'
        result = pocket.main(['--binary', str(self.bin), '--approved-reference', str(self.source),
                              '--say', 'Hello Kiano.', '--out', str(target)])
        self.assertEqual(result, 0)
        self.assertEqual((target / 'alfred.wav').stat().st_mode & 0o777, 0o600)
        self.assertEqual(target.stat().st_mode & 0o777, 0o700)

    def test_blind_comparison(self):
        target = self.root / 'comparison'
        self.assertEqual(pocket.main(['--binary', str(self.bin), '--approved-reference', str(self.source),
                                      '--out', str(target)]), 0)
        self.assertEqual(len(list(target.glob('sample_*.wav'))), 3)
        self.assertTrue((target / 'private_answer_key.json').is_file())


if __name__ == '__main__':
    unittest.main()
