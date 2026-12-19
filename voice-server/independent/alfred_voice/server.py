"""Authenticated, loopback-only voice lab HTTP adapter; not a production deployment."""
from __future__ import annotations

import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import threading
from .engine import MAX_CHARS, MAX_PCM_BYTES, Reference, validate_text, wav_from_pcm

MAX_BODY = 8 * 1024


def make_server(engine, reference: Reference, *, mode: str, secret: str, port: int = 8765):
    if not isinstance(secret, str) or len(secret) < 32 or not secret.isascii() or any(c.isspace() for c in secret):
        raise ValueError("Set a random owner-only ALFRED_LAB_SECRET of at least 32 ASCII characters")
    token = ("Bearer " + secret).encode()
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            # Never log prompts, headers or request paths.
            pass

        def setup(self):
            super().setup()
            self.connection.settimeout(15)

        def reply(self, code, value, content_type="application/json"):
            body = value if isinstance(value, bytes) else json.dumps(value).encode()
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            self.wfile.write(body)

        def authorized(self):
            values = self.headers.get_all("Authorization", [])
            return len(values) == 1 and hmac.compare_digest(values[0].encode("utf-8"), token)

        def do_GET(self):
            if not self.authorized():
                self.reply(401, {"error": "unauthorized"})
            elif self.path == "/health":
                self.reply(200, {"ready": True, "engine": "cosyvoice3", "mode": mode})
            else:
                self.reply(404, {"error": "not found"})

        def do_POST(self):
            if not self.authorized():
                self.reply(401, {"error": "unauthorized"})
                return
            if self.path not in ("/speech", "/speech/stream"):
                self.reply(404, {"error": "not found"})
                return
            try:
                lengths = self.headers.get_all("Content-Length", [])
                if len(lengths) != 1 or self.headers.get("Transfer-Encoding") or not lengths[0].isdigit():
                    raise ValueError()
                size = int(lengths[0])
                if not 1 <= size <= MAX_BODY:
                    self.reply(413, {"error": "request too large"})
                    return
                if self.headers.get_content_type() != "application/json":
                    self.reply(415, {"error": "expected JSON"})
                    return
                payload = json.loads(self.rfile.read(size))
                if not isinstance(payload, dict) or set(payload) != {"text"}:
                    raise ValueError()
                text = validate_text(payload["text"])
            except (ValueError, TypeError, UnicodeError, TimeoutError):
                self.reply(400, {"error": "invalid request"})
                return
            if not lock.acquire(blocking=False):
                self.reply(429, {"error": "voice engine busy"})
                return
            streaming = self.path == "/speech/stream"
            iterator = None
            headers_sent = False
            try:
                iterator = iter(engine.chunks(text, reference, mode=mode, stream=streaming))
                # Do not return a successful status until actual model PCM is available.
                first = next(iterator)
                if not first or len(first) % 2:
                    raise RuntimeError()
                if streaming:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("X-PCM-Format", "s16le")
                    self.send_header("X-Sample-Rate", str(engine.sample_rate))
                    self.send_header("X-Channels", "1")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Transfer-Encoding", "chunked")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    headers_sent = True
                    self.close_connection = True
                data = bytearray()
                total = 0
                from itertools import chain
                for chunk in chain((first,), iterator):
                    if not isinstance(chunk, bytes) or len(chunk) % 2:
                        raise RuntimeError()
                    total += len(chunk)
                    if total > MAX_PCM_BYTES:
                        raise RuntimeError()
                    if streaming:
                        self.wfile.write(f"{len(chunk):X}\r\n".encode() + chunk + b"\r\n")
                        self.wfile.flush()
                    else:
                        data.extend(chunk)
                if streaming:
                    self.wfile.write(b"0\r\n\r\n")
                else:
                    self.reply(200, wav_from_pcm(bytes(data), engine.sample_rate), "audio/wav")
            except (BrokenPipeError, ConnectionResetError, TimeoutError):
                self.close_connection = True
            except Exception:
                self.close_connection = True
                if not headers_sent:
                    self.reply(503, {"error": "local model generation failed"})
            finally:
                try:
                    if iterator is not None and hasattr(iterator, "close"):
                        iterator.close()
                finally:
                    lock.release()

    # Loopback is deliberate. Remote service ingress and certificate management
    # must be reviewed separately before integration. No public host option.
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    return server
