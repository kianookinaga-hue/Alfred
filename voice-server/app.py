import os, secrets, tempfile, threading
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel
from melo.api import TTS
from openvoice.api import ToneColorConverter
from openvoice import se_extractor
import torch

app = FastAPI()
lock = threading.Lock()
token = os.environ["WAYNE_VOICE_TOKEN"]
root = os.environ.get("CHECKPOINT_DIR", "checkpoints_v2")
reference = os.environ.get("VOICE_REFERENCE", "reference.wav")
model = TTS(language="EN", device="cpu")
converter = ToneColorConverter(root+"/converter/config.json", device="cpu")
converter.load_ckpt(root+"/converter/checkpoint.pth")
target, _ = se_extractor.get_se(reference, converter, vad=True)
speaker = "EN-BR"
source = torch.load(root+"/base_speakers/ses/en-br.pth", map_location="cpu")

class Speech(BaseModel):
    text: str

@app.get("/health")
def health():
    return {"ready": True}

@app.post("/speech")
def speech(body: Speech, authorization: str = Header(default=""), x_voice_token: str = Header(default="")):
    if not secrets.compare_digest(x_voice_token or authorization.removeprefix("Bearer "), token):
        raise HTTPException(401)
    if not body.text.strip() or len(body.text)>2000:
        raise HTTPException(400)
    with lock, tempfile.TemporaryDirectory() as d:
        model.tts_to_file(body.text, model.hps.data.spk2id[speaker], d+"/base.wav")
        converter.convert(audio_src_path=d+"/base.wav", src_se=source, tgt_se=target, output_path=d+"/out.wav")
        with open(d+"/out.wav","rb") as f:
            return Response(f.read(), media_type="audio/wav")
