"""Bounded CPU speech generator, using the pinned upstream ONNX runtime."""
import queue
import threading
import time
import numpy as np

class Busy(Exception):
    pass

class SpeechEngine:
    def __init__(self, runtime, reference_path):
        self.runtime = runtime
        self.voice = runtime.encode_reference_audio(reference_path)
        if not self.voice:
            raise RuntimeError("Voice conditioning is empty")
        self.rate = int(runtime.codec_meta["codec_config"]["sample_rate"])
        if self.rate != 48000:
            raise RuntimeError("Unexpected model sample rate")
        self.lock = threading.Lock()

    @classmethod
    def load(cls, reference_path):
        from onnx_tts_runtime import OnnxTtsRuntime
        runtime = OnnxTtsRuntime(thread_count=2, max_new_frames=375, execution_provider="cpu")
        return cls(runtime, reference_path)

    def begin(self, text):
        if not self.lock.acquire(blocking=False):
            raise Busy()
        q = queue.Queue(maxsize=16)
        cancelled = threading.Event()
        done = threading.Event()
        failure = []
        deadline = time.monotonic() + 75
        def send(value):
            while not cancelled.is_set() and time.monotonic() < deadline:
                try:
                    q.put(value, timeout=.1)
                    return
                except queue.Full:
                    continue
            raise InterruptedError("Client disconnected")

        def generate():
            try:
                # Encode the authorized reference once at startup, not per request.
                rt = self.runtime
                chunks = rt.split_voice_clone_text(text, max_tokens=75)
                if not chunks:
                    raise ValueError("No speech text")
                emitted = 0
                first = None
                for index, chunk in enumerate(chunks):
                    rt.codec_streaming_session.reset()
                    pending = []
                    def flush(force=False):
                        nonlocal emitted, first
                        ahead = 0 if first is None else emitted / self.rate - (time.monotonic() - first)
                        target = 1 if ahead < .25 else 2 if ahead < .65 else 4
                        if not pending or (not force and len(pending) < target):
                            return
                        rows = list(pending)
                        pending.clear()
                        decoded = rt.codec_streaming_session.run_frames(rows)
                        if decoded is None:
                            return
                        audio, size = decoded
                        if size <= 0:
                            return
                        mono = np.asarray(audio[0, :, :size], dtype=np.float32).mean(axis=0)
                        if not np.isfinite(mono).all():
                            raise RuntimeError("Non-finite speech samples")
                        pcm = (np.clip(mono, -1, 1) * 32767).astype("<i2").tobytes()
                        if first is None:
                            first = time.monotonic()
                        emitted += int(size)
                        send(pcm)
                    def on_frame(_frames, _index, frame):
                        if cancelled.is_set() or time.monotonic() > deadline:
                            raise InterruptedError("Speech request ended")
                        pending.append(list(frame))
                        flush()
                    try:
                        rows = rt.build_voice_clone_request_rows(self.voice, rt.encode_text(chunk))
                        frames = rt.generate_audio_frames(rows, on_frame=on_frame)
                        flush(True)
                        if not frames:
                            raise RuntimeError("No speech generated")
                        if len(frames) >= 375:
                            raise RuntimeError("Speech exceeded generation limit")
                    finally:
                        rt.codec_streaming_session.reset()
                    if index < len(chunks) - 1:
                        pause = rt.estimate_voice_clone_inter_chunk_pause_seconds(chunk)
                        samples = max(0, int(round(self.rate * pause)))
                        emitted += samples
                        send(bytes(samples * 2))
                if not emitted:
                    raise RuntimeError("No audio generated")
            except InterruptedError:
                if not cancelled.is_set():
                    failure.append("Speech generation timed out")
            except Exception:
                # Never print text or voice data to shared logs.
                failure.append("Speech generation failed")
            finally:
                self.lock.release()
                done.set()
        thread = threading.Thread(target=generate, daemon=True)
        try:
            thread.start()
        except BaseException:
            self.lock.release()
            raise

        def stream():
            try:
                while True:
                    try:
                        value = q.get(timeout=.25)
                    except queue.Empty:
                        if done.is_set():
                            if failure:
                                raise RuntimeError(failure[0])
                            break
                        continue
                    yield value
            finally:
                cancelled.set()
        return stream()
