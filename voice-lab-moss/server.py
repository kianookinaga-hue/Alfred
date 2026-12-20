"""Private staging service; no public controls, no uploaded reference endpoint."""
import os
import secrets
import hashlib
from pathlib import Path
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
    reference = os.environ.get("ALFRED_REFERENCE", "reference.wav")
    # Identity is tied to the exact authorized reference and pinned runtime.
    artifact_identity = Path("model-profile.sha256").read_text().strip()
    if len(artifact_identity) != 64 or any(c not in "0123456789abcdef" for c in artifact_identity):
        raise RuntimeError("Missing verified model artifact identity")
    app.state.profile = hashlib.sha256(b"MOSS-TTS-Nano-ONNX:dc75ef90620157bc73cd2950614c79b4eba3ee01:" + artifact_identity.encode() + Path(reference).read_bytes()).hexdigest()
    app.state.engine = SpeechEngine.load(reference)
    yield

app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

class Speech(BaseModel):
    text: str = Field(min_length=1, max_length=600)

@app.get("/health")
def health(x_alfred_voice_token: str = Header(default="")):
    if not secrets.compare_digest(x_alfred_voice_token.encode(), app.state.token.encode()):
        raise HTTPException(401, "Unauthorized")
    return {"ready": True, "model": "MOSS-TTS-Nano-ONNX", "sample_rate": 48000, "profile": app.state.profile}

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
                                      "X-Channels": "1", "X-Alfred-Voice-Profile": app.state.profile, "Cache-Control": "no-store"})

