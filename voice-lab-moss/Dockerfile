FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 HF_HUB_DISABLE_TELEMETRY=1 OMP_NUM_THREADS=2
RUN apt-get update && apt-get install -y --no-install-recommends git ffmpeg libsndfile1 libgomp1 && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 app
RUN git clone https://github.com/OpenMOSS/MOSS-TTS-Nano.git /opt/moss && git -C /opt/moss checkout dc75ef90620157bc73cd2950614c79b4eba3ee01
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch==2.7.0 torchaudio==2.7.0
RUN pip install numpy==2.2.6 onnxruntime==1.22.1 sentencepiece==0.2.1 huggingface_hub==0.34.4 fastapi==0.115.12 uvicorn==0.34.2 soundfile==0.13.1
RUN chown -R app:app /opt/moss
USER app
WORKDIR /home/app
ENV PYTHONPATH=/opt/moss
COPY --chown=app:app engine.py server.py reference.mp3 ./
RUN ffmpeg -v error -y -i reference.mp3 -t 10 -ac 1 -ar 48000 reference.wav && rm reference.mp3
# Public model weights only; the private reference is never sent to model publishers.
RUN python -c "from onnx_tts_runtime import ensure_browser_onnx_model_dir; print(ensure_browser_onnx_model_dir())"
EXPOSE 7860
CMD ["uvicorn","server:app","--host","0.0.0.0","--port","7860"]
