FROM python:3.9-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ffmpeg libsndfile1 build-essential && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 app
USER app
ENV PATH=/home/app/.local/bin:$PATH
WORKDIR /home/app
RUN pip install --no-cache-dir "numpy<2" "torch==2.1.2" "torchaudio==2.1.2" --extra-index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir git+https://github.com/myshell-ai/OpenVoice.git git+https://github.com/myshell-ai/MeloTTS.git fastapi uvicorn
RUN python -m unidic download
COPY --chown=app:app . .
EXPOSE 7860
CMD ["uvicorn","app:app","--host","0.0.0.0","--port","7860"]
