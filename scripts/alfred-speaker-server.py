"""Private owner speaker verification service. Run on an owner-controlled host.
No raw audio is retained. Not a login or liveness detector.
"""
import hmac
import io
import json
import math
import os
import tempfile
import wave
from array import array
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

MAX_BYTES = 16_000 * 2 * 21 + 44

def decode_wav(raw, minimum=1.0):
    with wave.open(io.BytesIO(raw), "rb") as wav:
        if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, 16000):
            raise ValueError("Expected mono 16 kHz PCM")
        count = wav.getnframes()
        if not minimum * 16000 <= count <= 20 * 16000:
            raise ValueError("Invalid sample duration")
        pcm = array("h")
        pcm.frombytes(wav.readframes(count))
        if len(pcm) != count:
            raise ValueError("Truncated audio")
        import sys
        if sys.byteorder != "little":
            pcm.byteswap()
        values = [x / 32768 for x in pcm]
        if math.sqrt(sum(x*x for x in values)/len(values)) < 0.008:
            raise ValueError("Sample too quiet")
        return values

def unit(vector):
    norm = math.sqrt(sum(x*x for x in vector))
    if not math.isfinite(norm) or norm < 1e-9:
        raise ValueError("Invalid embedding")
    return [float(x/norm) for x in vector]

def similarity(a, b):
    if not a or len(a) != len(b):
        raise ValueError("Incompatible embedding")
    return sum(x*y for x,y in zip(unit(a),unit(b)))

class OwnerProfile:
    def __init__(self, path, embed, threshold=0.45):
        self.path, self.embed, self.threshold = Path(path), embed, threshold
        if not 0.2 <= threshold <= 0.9:
            raise ValueError("Invalid threshold")
    def status(self):
        return self.path.is_file()
    def enroll(self, raw):
        if self.status():
            raise FileExistsError("Profile already enrolled")
        samples = decode_wav(raw, 8)
        # Compare independent windows to reject inconsistent enrollment.
        windows = [unit(self.embed(samples[i:i+64000])) for i in range(0,len(samples)-63999,64000)]
        if len(windows)<2 or any(similarity(a,b)<self.threshold for i,a in enumerate(windows) for b in windows[i+1:]):
            raise ValueError("Enrollment inconsistent; record alone in a quiet room")
        profile = unit([sum(row[i] for row in windows)/len(windows) for i in range(len(windows[0]))])
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(dir=self.path.parent)
        try:
            with os.fdopen(fd,"w") as out:
                json.dump(profile,out)
            os.link(name,self.path) # never overwrite an enrolled profile
        finally:
            os.unlink(name)
    def verify(self, raw):
        profile = json.loads(self.path.read_text())
        samples = decode_wav(raw)
        width, hop = 2 * 16000, 16000
        if len(samples) <= width:
            windows = [samples]
        else:
            starts = list(range(0, len(samples) - width + 1, hop))
            final = len(samples) - width
            if starts[-1] != final:
                starts.append(final)
            windows = [samples[start:start + width] for start in starts]
        # Every overlapping segment must match; never transcribe a mixed-speaker turn.
        return all(similarity(profile, self.embed(window)) >= self.threshold for window in windows)

def create_server(profile, token):
    if len(token)<32:
        raise ValueError("Set a strong speaker service token")
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def do_POST(self):
            def send(status, body):
                data=json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type","application/json")
                self.send_header("Cache-Control","no-store")
                self.send_header("Content-Length",str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            if not hmac.compare_digest(self.headers.get("Authorization",""),"Bearer "+token):
                return send(401,{"error":"Unauthorized"})
            try:
                if self.path=="/status": return send(200,{"enrolled":profile.status()})
                if self.path not in ("/enroll","/verify"): return send(404,{"error":"Not found"})
                length=int(self.headers.get("Content-Length","0"))
                if not 44<=length<=MAX_BYTES: return send(413,{"error":"Invalid sample length"})
                if self.headers.get("Content-Type")!="audio/wav": return send(415,{"error":"Expected WAV"})
                raw=self.rfile.read(length)
                if len(raw)!=length: return send(400,{"error":"Incomplete sample"})
                if self.path=="/enroll":
                    profile.enroll(raw)
                    return send(200,{"enrolled":True})
                if not profile.status(): return send(409,{"error":"Enrollment required"})
                return send(200,{"matched":profile.verify(raw)})
            except FileExistsError: return send(409,{"error":"Profile already enrolled"})
            except (ValueError,wave.Error,EOFError): return send(400,{"error":"Sample rejected; use clear speech"})
            except Exception: return send(503,{"error":"Speaker model unavailable"})
    class Server(HTTPServer):
        def get_request(self):
            sock, addr = super().get_request()
            sock.settimeout(15)
            return sock, addr
    return Server(("127.0.0.1", int(os.environ.get("ALFRED_SPEAKER_PORT","8789"))),Handler)

def main():
    import torch
    from speechbrain.inference.classifiers import EncoderClassifier
    token=os.environ["ALFRED_SPEAKER_TOKEN"]
    model=EncoderClassifier.from_hparams(source="speechbrain/spkrec-ecapa-voxceleb",savedir=os.environ.get("ALFRED_SPEAKER_MODEL_DIR","speaker-model"))
    def embed(samples):
        with torch.inference_mode():
            return model.encode_batch(torch.tensor(samples,dtype=torch.float32).unsqueeze(0)).flatten().tolist()
    profile=OwnerProfile(os.environ.get("ALFRED_SPEAKER_PROFILE",str(Path.home()/".alfred"/"speaker.json")),embed,float(os.environ.get("ALFRED_SPEAKER_THRESHOLD","0.45")))
    create_server(profile,token).serve_forever()

if __name__=="__main__":
    main()
