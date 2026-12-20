---
title: Alfred MOSS Voice Lab
sdk: docker
app_port: 7860
---
Private, CPU-only staging server. It streams 48 kHz mono signed 16-bit little-endian PCM. Research-only integration is documented in INTEGRATION.md; it is not activated or hosted in production. The startup caches voice conditioning from the existing authorized reference. No public user interface or file upload; access requires an independent staging token. The upstream runtime is pinned at dc75ef90620157bc73cd2950614c79b4eba3ee01; model weights are downloaded at image build and not committed. Model sources: https://github.com/OpenMOSS/MOSS-TTS-Nano and https://huggingface.co/OpenMOSS-Team/MOSS-TTS-Nano-100M-ONNX . The smoke test measures a warm request and validates authorization, PCM and realtime throughput. Actual perceived quality must be selected by listening, and the result is CPU/hardware-dependent. No paid hardware may be enabled. Research branch only.

