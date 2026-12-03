import os, io, secrets, threading
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Header
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field
from pocket_tts import TTSModel
from scipy.io.wavfile import write

lock = threading.Lock()
model = voice = None
@asynccontextmanager
async def lifespan(app):
    global model, voice
    if not os.environ.get("VOICE_TOKEN"):
        raise RuntimeError("VOICE_TOKEN required")
    model = TTSModel.load_model()
    voice = model.get_state_for_audio_prompt(os.environ.get("VOICE_FILE", "/voice/alfred.mp3"))
    yield

app = FastAPI(lifespan=lifespan)
class Request(BaseModel):
    text: str = Field(min_length=1,max_length=2000)

@app.get("/health")
def health():
    return {"ready": model is not None and voice is not None}

@app.post("/speech")
def speech(body: Request, authorization: str = Header(default="")):
    if not secrets.compare_digest(authorization, "Bearer "+os.environ["VOICE_TOKEN"]):
        raise HTTPException(401)
    with lock:
        audio = model.generate_audio(voice, body.text)
        out = io.BytesIO()
        write(out, model.sample_rate, audio.detach().cpu().numpy())
    return Response(out.getvalue(), media_type="audio/wav", headers={"Cache-Control":"no-store"})

@app.get("/",response_class=HTMLResponse)
def dashboard():
    return """<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Wayne Cloud</title><style>body{background:#101419;color:#ddd;font:16px system-ui;padding:24px;max-width:700px;margin:auto}h1{letter-spacing:4px}section{border:1px solid #41464d;padding:20px;margin:12px 0}button{background:#772b30;color:white;padding:12px;border:0}</style><h1>WAYNE CLOUD</h1><section>VOICE SERVICE <p id="status">Checking...</p><button onclick="check()">Refresh status</button></section><section>ALFRED / Dedicated speech compute</section><script>async function check(){try{let r=await fetch('/health');let d=await r.json();document.querySelector('#status').textContent=d.ready?'READY':'INITIALIZING'}catch{document.querySelector('#status').textContent='UNAVAILABLE'}}check();setInterval(check,15000)</script>"""
