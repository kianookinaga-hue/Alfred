"""Private staging service; no public controls, no uploaded reference endpoint."""
import os
import secrets
from contextlib import asynccontextmanager
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from engine import SpeechEngine, Busy

@asynccontextmanager
async def lifespan(app):
    token = os.environ.get("ALFRED_LAB_TOKEN", "")
    if len(token) < 32:
        raise RuntimeError("A strong staging token is required")
    app.state.token = token
    app.state.engine = SpeechEngine.load(os.environ.get("ALFRED_REFERENCE", "reference.wav"))
    yield

app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

class Speech(BaseModel):
    text: str = Field(min_length=1, max_length=600)

@app.get("/health")
def health():
    return {"ready": True, "model": "MOSS-TTS-Nano-ONNX", "sample_rate": 48000}

@app.post("/speech")
def speech(body: Speech, x_alfred_voice_token: str = Header(default="")):
    if not secrets.compare_digest(x_alfred_voice_token.encode(), app.state.token.encode()):
        raise HTTPException(401, "Unauthorized")
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Empty message")
    try:
        stream = app.state.engine.begin(text)
    except Busy:
        raise HTTPException(503, "Voice engine busy")
    return StreamingResponse(stream, media_type="application/octet-stream",
                             headers={"X-PCM-Format": "s16le", "X-Sample-Rate": "48000",
                                      "X-Channels": "1", "Cache-Control": "no-store"})
