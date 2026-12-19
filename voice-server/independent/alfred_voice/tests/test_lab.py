import array
import csv
import http.client
import io
import json
import math
from pathlib import Path
import tempfile
import threading
import unittest
import wave
import zipfile

from alfred_voice import dataset as d, engine as e
from alfred_voice.server import make_server

def fixture_wav(seconds=16):
    a = array.array("h", (int(4500 * math.sin(i / 10)) if (i // 24000) % 4 != 3 else 0
                          for i in range(24000 * seconds)))
    return d.wav_bytes(a)

class DatasetTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.archive = self.root / "refs.zip"
        self.audio = fixture_wav()
        with zipfile.ZipFile(self.archive, "w") as z:
            for name in d.SOURCE_NAMES: z.writestr("alfred_voice_samples/" + name, self.audio)
        self.out = self.root / "data"

    def tearDown(self): self.tmp.cleanup()

    def test_intake_partition_and_hashes(self):
        m = d.prepare(self.archive, self.out)
        self.assertEqual(m["total_seconds"], 48)
        for source in d.SOURCE_NAMES:
            entries = [c for c in m["clips"] if c["source"] == source]
            self.assertEqual(entries[0]["start_frame"], 0)
            self.assertEqual(entries[-1]["end_frame"], 16*24000)
            self.assertEqual([c["end_frame"] for c in entries[:-1]], [c["start_frame"] for c in entries[1:]])
            original = d.pcm_from_wav(self.audio)
            assembled = array.array("h")
            for c in entries: assembled.extend(d.pcm_from_wav(d.clip_path(self.out, c).read_bytes()))
            self.assertEqual(original, assembled)
        self.assertEqual(self.out.stat().st_mode & 0o777, 0o700)

    def test_reject_zip_traversal(self):
        with zipfile.ZipFile(self.archive, "a") as z: z.writestr("../reference_1.wav", self.audio)
        with self.assertRaises(ValueError): d.prepare(self.archive, self.out)
        self.assertFalse(self.out.exists())

    def test_review_gate_and_holdout(self):
        m = d.prepare(self.archive, self.out)
        cid = m["clips"][0]["clip_id"]
        with self.assertRaises(ValueError): d.reference(self.out, cid)
        with self.assertRaises(ValueError): d.export_training(self.out, self.root / "train")
        reviewed = set()
        for source in (d.SOURCE_NAMES[0], d.SOURCE_NAMES[-1]):
            reviewed.add(next(c["clip_id"] for c in m["clips"] if c["source"] == source))
        with (self.out / "review.csv").open("w", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=d.REVIEW_FIELDS); writer.writeheader()
            for c in m["clips"]:
                yes = c["clip_id"] in reviewed
                writer.writerow({"clip_id": c["clip_id"], "approved": "yes" if yes else "no",
                                 "transcript": "Test reviewed words." if yes else "", "notes": ""})
        self.assertTrue(d.reference(self.out, cid, require_transcript=True)[0].is_file())
        result = d.export_training(self.out, self.root / "train")
        self.assertEqual(result, {"train": 1, "validation": 1})
        self.assertIn("reference_1", (self.root / "train/train/wav.scp").read_text())
        self.assertIn("reference_3", (self.root / "train/validation/wav.scp").read_text())

    def test_no_git_output(self):
        repo = self.root / "repo"; repo.mkdir(); (repo / ".git").mkdir()
        with self.assertRaises(ValueError): d.prepare(self.archive, repo / "data")

    def test_tampered_clip(self):
        m = d.prepare(self.archive, self.out)
        clip = m["clips"][0]
        (self.out / clip["file"]).write_bytes(b"tampered")
        with self.assertRaises(ValueError): d.clip_path(self.out, clip)

    def test_reject_wrong_audio_format(self):
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setparams((2, 2, 24000, 0, "NONE", "not compressed"))
            w.writeframes(b"\0" * 96000)
        with self.assertRaises(ValueError): d.pcm_from_wav(buf.getvalue())

class FakeEngine:
    # Protocol fixture only, not cloned speech. Its output is never delivered as Alfred.
    sample_rate = 24000
    device = "test-fixture"
    def chunks(self, text, reference, **kwargs):
        yield b"\x01\x00" * 2400
        yield b"\x02\x00" * 2400

class FailingEngine(FakeEngine):
    def chunks(self, *args, **kwargs):
        raise RuntimeError("internal error containing private text")
        yield b""  # generator

class EngineTests(unittest.TestCase):
    def test_invalid_text(self):
        for s in ("", "x"*1001, "<|endofprompt|>", None, "x\0"):
            with self.assertRaises(ValueError): e.validate_text(s)

    def test_render_pcm_fixture(self):
        audio, metrics = e.render(FakeEngine(), "Test", e.Reference(Path("/private/ref.wav")), mode="reference-only")
        with wave.open(io.BytesIO(audio)) as w:
            self.assertEqual(w.getnframes(), 4800)
            self.assertEqual(w.getframerate(), 24000)
        self.assertEqual(metrics["audio_seconds"], 0.2)

    def test_missing_model_refuses_instead_of_fallback(self):
        with tempfile.TemporaryDirectory() as t:
            with self.assertRaises(RuntimeError): e.CosyVoiceEngine(Path(t), Path(t))

    def test_lfs_pointer_is_not_weight(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "llm.pt"
            p.write_bytes(b"version https://git-lfs.github.com/spec/v1")
            self.assertIn("llm.pt", e.missing_weights(Path(t)))

    def test_comparison_labels_hide_reference(self):
        with tempfile.TemporaryDirectory() as t:
            out = Path(t) / "blind"
            report = e.comparison(FakeEngine(), [("ref", e.Reference(Path("/r")))], out, mode="reference-only")
            self.assertEqual(report["samples"], 3)
            self.assertNotIn("ref,", (out / "ratings.csv").read_text())
            self.assertIn("ref", (out / "private_answer_key.json").read_text())

class ServerTests(unittest.TestCase):
    secret = "local-test-secret-" + "a"*40
    def request(self, backend, method, route, token=True, payload=None):
        server = make_server(backend, e.Reference(Path("/unused")), mode="reference-only", secret=self.secret, port=0)
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=4)
        try:
            headers = {"Content-Type": "application/json"}
            if token: headers["Authorization"] = "Bearer " + self.secret
            conn.request(method, route, body=json.dumps(payload) if payload is not None else None, headers=headers)
            resp = conn.getresponse()
            return resp.status, dict(resp.getheaders()), resp.read()
        finally:
            conn.close()
            server.shutdown(); server.server_close(); thread.join()

    def test_auth_required(self):
        code, _, _ = self.request(FakeEngine(), "POST", "/speech", False, {"text":"Test"})
        self.assertEqual(code, 401)

    def test_reject_client_reference_override(self):
        code, _, _ = self.request(FakeEngine(), "POST", "/speech", True, {"text":"Test", "reference":"/etc/passwd"})
        self.assertEqual(code, 400)

    def test_buffered_wav_response(self):
        code, headers, body = self.request(FakeEngine(), "POST", "/speech", True, {"text":"Test"})
        self.assertEqual(code, 200); self.assertEqual(headers["Content-Type"], "audio/wav")
        with wave.open(io.BytesIO(body)) as w: self.assertEqual(w.getnframes(), 4800)

    def test_streaming_pcm(self):
        code, headers, body = self.request(FakeEngine(), "POST", "/speech/stream", True, {"text":"Test"})
        self.assertEqual(code, 200); self.assertEqual(headers["X-PCM-Format"], "s16le")
        self.assertEqual(len(body), 9600)

    def test_generation_error_redacted_no_fallback(self):
        code, _, body = self.request(FailingEngine(), "POST", "/speech", True, {"text":"Test"})
        self.assertEqual(code, 503); self.assertNotIn(b"private text", body)

    def test_reject_weak_secret(self):
        with self.assertRaises(ValueError):
            make_server(FakeEngine(), e.Reference(Path("/unused")), mode="reference-only", secret="weak", port=0)

if __name__ == "__main__": unittest.main()
