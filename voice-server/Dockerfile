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
RUN python -c "import urllib.request,zipfile; urllib.request.urlretrieve('https://myshell-public-repo-host.s3.amazonaws.com/openvoice/checkpoints_v2_0417.zip','/tmp/checkpoints.zip'); zipfile.ZipFile('/tmp/checkpoints.zip').extractall('.')" && rm /tmp/checkpoints.zip
RUN test -f checkpoints_v2/converter/checkpoint.pth && ffmpeg -y -i reference.mp3 -ac 1 -ar 22050 reference.wav
EXPOSE 7860
CMD ["uvicorn","app:app","--host","0.0.0.0","--port","7860"]
