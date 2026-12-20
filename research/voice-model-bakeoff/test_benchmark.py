import importlib.util
import unittest
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

spec = importlib.util.spec_from_file_location("benchmark", Path(__file__).with_name("benchmark.py"))
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)

class MetricsTest(unittest.TestCase):
    def test_realtime_stream(self):
        r = b.metrics([(0.2, 4800), (0.25, 4800), (0.4, 4800)], 0.5, 24000)
        self.assertEqual(r["first_20ms_ms"], 200)
        self.assertEqual(r["simulated_start_ms"], 250)
        self.assertEqual(r["simulated_gaps"], 0)
        self.assertAlmostEqual(r["rtf"], 1.667)
    def test_stall(self):
        r = b.metrics([(0.1, 9600), (0.6, 9600)], 0.7, 24000)
        self.assertEqual(r["simulated_gaps"], 1)
    def test_header_or_partial_pcm_rejected(self):
        for trace in ([], [(0.1, 3)]):
            with self.assertRaises(ValueError):
                b.metrics(trace, 0.2, 24000)
    def test_actual_pcm_not_header(self):
        r = b.metrics([(0.01, 2), (0.25, 1920)], 0.3, 24000)
        self.assertEqual(r["first_20ms_ms"], 250)
        self.assertEqual(r["simulated_start_ms"], 300)
    def test_moss_rate(self):
        r = b.metrics([(0.1, 48000 * 2)], 0.3, 48000)
        self.assertEqual(r["audio_seconds"], 1)

    def test_local_pcm_endpoint(self):
        requests = []
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                requests.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                pcm = bytes(48000 * 2)
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(pcm)))
                self.end_headers()
                self.wfile.write(pcm)
            def log_message(self, *args):
                pass
        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                result = b.benchmark_once("moss", server.server_port, "synthetic-test", "", "Test.")
                self.assertEqual(result["audio_seconds"], 1)
                self.assertEqual(requests[0][0], "/v1/audio/speech")
                self.assertTrue(requests[0][1]["stream"])
                self.assertEqual(requests[0][1]["response_format"], "pcm")
            finally:
                server.shutdown()
                thread.join()

if __name__ == "__main__":
    unittest.main()
