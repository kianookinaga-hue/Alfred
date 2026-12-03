
/* ==========================================
   ALFRED // SPEECH CONTROLLER
   BUILD 51
   STABILIZED AUDIO GENERATION
========================================== */

import {
  PCMPlayerWorklet as PCMPlayer
} from "./PCMPlayerWorklet.js?v=50";

const BUILD = 51;
const SAMPLE_RATE = 24000;
const DB_NAME = "pocket-voice-db";
const DB_VERSION = 1;
const STORE_NAME = "voices";
const MAX_VOICE_SECONDS = 10;

const VOICE_PERSONAS = {
  alba: { label: "Alba", desc: "Warm British narrator" },
  charles: { label: "Charles", desc: "Deep and commanding" },
  anna: { label: "Anna", desc: "Clear American voice" },
  eve: { label: "Eve", desc: "Crisp and precise" },
  liam: { label: "Liam", desc: "Measured storyteller" },
  olivia: { label: "Olivia", desc: "Expressive performer" },
  noah: { label: "Noah", desc: "Thoughtful and composed" },
  maya: { label: "Maya", desc: "Bright and energetic" },
  jean: { label: "Jean", desc: "Deep French baritone" },
  sam: { label: "Sam", desc: "Relaxed and natural" }
};

class PocketVoice {

  constructor() {

    this.worker = null;
    this.player = null;
    this.audioContext = null;

    this.isWorkerReady = false;
    this.isGenerating = false;
    this.isPlaying = false;
    this.isEncoding = false;
    this.isSwitchingVoice = false;
    this.isRecording = false;
    this.isStopping = false;

    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.recordingTimer = null;
    this.recordingSeconds = 0;

    this.customVoiceLoaded = false;
    this.lastClonedPCM = null;
    this.isLoadingSavedVoice = false;
    this.activeSavedVoiceId = null;

    this.generationStartTime = 0;
    this.currentChunks = [];
    this.lastAudioUrl = null;
    this.deferStreamEnd = false;

    this.rtfMovingAvg = 0;
    this.builtinVoices = [];
    this.activeVoice = null;

    this.el = {};

    const elements = {
      btnRecord: "btn-record",
      recordLabel: "record-label",
      recTimer: "rec-timer",
      btnUpload: "btn-upload",
      fileUpload: "file-upload",
      cloneStatus: "clone-status",
      savedVoicesList: "saved-voices-list",
      savedEmpty: "saved-empty",
      voiceGallery: "voice-gallery",
      langSelect: "language-select",
      voiceSelect: "voice-select",
      textInput: "text-input",
      charCount: "char-count",
      btnGenerate: "btn-generate",
      btnStop: "btn-stop",
      statusDot: "status-dot",
      statusText: "status-text",
      waveform: "waveform",
      statTTFB: "stat-ttfb",
      statRTFx: "stat-rtfx",
      btnDownload: "btn-download",
      saveModal: "save-modal",
      saveInput: "save-voice-name",
      saveCancel: "save-cancel",
      saveConfirm: "save-confirm"
    };

    for (const [key, id] of Object.entries(elements)) {
      this.el[key] = document.getElementById(id);
    }

    this.setupOnScreenConsole();
    this.bindEvents();
    this.setupWaveform();
    this.loadSavedVoices();
    this.init();

    console.log("ALFRED // CONTROLLER BUILD " + BUILD);
  }

  /* SYSTEM STATE */

  get busy() {
    return (
      this.isGenerating ||
      this.isPlaying ||
      this.isEncoding ||
      this.isSwitchingVoice ||
      this.isRecording ||
      this.isStopping
    );
  }

  /* DEBUG CONSOLE */

  setupOnScreenConsole() {

    if (
      new URLSearchParams(location.search)
        .get("debug") !== "1"
    ) return;

    const panel = document.createElement("div");

    panel.style.cssText = `
      position:fixed;
      bottom:0;
      left:0;
      right:0;
      height:180px;
      overflow:auto;
      background:#0b1017;
      color:#7dd3fc;
      font:11px monospace;
      padding:10px;
      z-index:99999;
      border-top:1px solid #334155;
      box-sizing:border-box;
    `;

    const header = document.createElement("div");
    header.textContent = "ALFRED // DEBUG CONSOLE";

    const clear = document.createElement("button");
    clear.textContent = "Clear";
    clear.style.cssText = "float:right;";

    const logs = document.createElement("div");

    clear.onclick = () => {
      logs.textContent = "";
    };

    header.appendChild(clear);
    panel.append(header, logs);
    document.body.appendChild(panel);

    const stringify = value => {

      if (value instanceof Error) {
        return value.message + "\n" + (value.stack || "");
      }

      if (typeof value === "object") {
        try {
          return JSON.stringify(value);
        } catch {
          return String(value);
        }
      }

      return String(value);
    };

    const add = (type, args) => {

      const line = document.createElement("div");

      line.style.color =
        type === "error" ? "#fb7185" :
        type === "warn" ? "#fbbf24" :
        "#7dd3fc";

      line.textContent =
        "[" + new Date().toLocaleTimeString() + "] " +
        args.map(stringify).join(" ");

      logs.appendChild(line);

      while (logs.children.length > 200) {
        logs.firstChild.remove();
      }

      panel.scrollTop = panel.scrollHeight;
    };

    for (const type of ["log", "warn", "error"]) {

      const original = console[type].bind(console);

      console[type] = (...args) => {
        original(...args);
        add(type, args);
      };
    }

    window.addEventListener("error", event => {
      add("error", [event.message]);
    });

    window.addEventListener(
      "unhandledrejection",
      event => add("error", [event.reason])
    );
  }

  /* EVENTS */

  bindEvents() {

    this.el.fileUpload.removeAttribute("accept");

    this.el.btnRecord.addEventListener(
      "click",
      () => this.toggleRecording()
    );

    this.el.btnUpload.addEventListener(
      "click",
      () => {
        if (!this.busy && this.isWorkerReady) {
          this.el.fileUpload.click();
        }
      }
    );

    this.el.fileUpload.addEventListener(
      "change",
      event => this.handleFileUpload(event)
    );

    this.el.textInput.addEventListener(
      "input",
      () => this.updateCharacterCount()
    );

    document.querySelectorAll(".sample-pill")
      .forEach(button => {

        button.addEventListener("click", () => {

          this.el.textInput.value =
            button.dataset.text || "";

          this.updateCharacterCount();
        });
      });

    this.el.btnGenerate.addEventListener(
      "click",
      () => this.generate()
    );

    this.el.btnStop.addEventListener(
      "click",
      () => this.stop()
    );

    this.el.langSelect.addEventListener(
      "change",
      () => this.changeLanguage()
    );

    this.el.voiceSelect.addEventListener(
      "change",
      () => this.selectVoice(this.el.voiceSelect.value)
    );

    this.el.btnDownload.addEventListener(
      "click",
      () => this.downloadAudio()
    );

    this.el.saveCancel.addEventListener(
      "click",
      () => this.closeSaveModal()
    );

    this.el.saveConfirm.addEventListener(
      "click",
      () => this.confirmSaveVoice()
    );

    this.el.saveInput.addEventListener(
      "keydown",
      event => {

        if (event.key === "Enter") {
          this.confirmSaveVoice();
        }

        if (event.key === "Escape") {
          this.closeSaveModal();
        }
      }
    );
  }

  updateCharacterCount() {

    this.el.charCount.textContent =
      this.el.textInput.value.length;
  }

  /* INITIALIZE INFERENCE */

  async init() {

    this.isWorkerReady = false;

    this.updateStatus("Initializing engine…", "loading");
    this.setCloneStatus("Loading speech models…", "");
    this.resetUI();

    try {

      const isIOS =
        /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (
          navigator.platform === "MacIntel" &&
          navigator.maxTouchPoints > 1
        );

      if (
        isIOS &&
        typeof MainThreadWorkerShim !== "undefined"
      ) {

        console.log(
          "ALFRED // iOS inference mode"
        );

        this.worker = new MainThreadWorkerShim(
          "./inference-worker.js?v=48"
        );

      } else {

        this.worker = new Worker(
          "./inference-worker.js?v=48"
        );
      }

      this.worker.onmessage = event => {
        this.handleWorkerMessage(event.data);
      };

      this.worker.onerror = event => {

        this.isWorkerReady = false;

        this.handleError(
          event.message || "Inference engine failed"
        );
      };

      if (this.worker._flushPendingOutbound) {
        this.worker._flushPendingOutbound();
      }

      this.worker.postMessage({
        type: "load"
      });

    } catch (error) {

      this.handleError(error.message);
    }
  }

  /* AUDIO ENGINE */

  async ensureAudioContext() {

    if (!this.audioContext) {

      const AudioContextClass =
        window.AudioContext ||
        window.webkitAudioContext;

      if (!AudioContextClass) {
        throw new Error("Web Audio is unavailable");
      }

      if (navigator.audioSession) {
        try {
          navigator.audioSession.type = "playback";
        } catch (_) {}
      }

      this.audioContext = new AudioContextClass({
        sampleRate: SAMPLE_RATE,
        latencyHint: "playback"
      });
    }

    if (this.audioContext.state !== "running") {
      await this.audioContext.resume();
    }

    if (!this.player) {

      this.player = new PCMPlayer(
        this.audioContext,
        {
          completeBeforePlayback: true,
          minBufferBeforePlaybackMs: 4000
        }
      );

      this.player.addEventListener(
        "firstPlayback",
        () => {

          if (!this.deferStreamEnd) return;

          this.isPlaying = true;

          this.updateStatus(
            "Alfred speaking…",
            "running"
          );

          this.resetUI();
        }
      );

      this.player.addEventListener(
        "buffering",
        () => {

          if (!this.busy) return;

          this.updateStatus(
            "Buffering audio…",
            "loading"
          );
        }
      );

      this.player.addEventListener(
        "playbackResumed",
        () => {

          this.updateStatus(
            "Alfred speaking…",
            "running"
          );
        }
      );

      this.player.addEventListener(
        "audioEnded",
        () => {

          if (!this.deferStreamEnd) return;

          this.deferStreamEnd = false;
          this.finalizePlayback();
        }
      );
    }

    await this.player.initPromise;

    console.log(
      "ALFRED // Stable audio playback ready"
    );
  }

  /* WORKER EVENTS */

  handleWorkerMessage(msg) {

    if (!msg || !msg.type) return;

    if (msg.type !== "audio_chunk") {
      console.log("[Worker Event]", msg.type);
    }

    switch (msg.type) {

      case "status":

        if (
          this.isPlaying ||
          this.deferStreamEnd ||
          this.isStopping
        ) break;

        if (this.isGenerating && msg.state === "idle") {
          break;
        }

        this.updateStatus(
          msg.status || "Processing…",
          msg.state
        );

        break;

      case "voices_loaded":

        this.builtinVoices = msg.voices || [];

        this.buildGallery(this.builtinVoices);

        this.populateVoices(
          this.builtinVoices,
          msg.defaultVoice
        );

        break;

      case "voice_encoded":

        this.isEncoding = false;
        this.customVoiceLoaded = true;
        this.activeVoice = "custom";

        this.addCustomToDropdown();

        this.el.voiceSelect.value = "custom";

        this.setCloneStatus(
          this.isLoadingSavedVoice
            ? "Voice loaded ✓"
            : "Voice cloned ✓",
          "ready"
        );

        if (!this.isLoadingSavedVoice) {
          this.activeSavedVoiceId = null;
          this.openSaveModal();
        }

        this.isLoadingSavedVoice = false;

        this.updateGalleryActive();
        this.updateSavedVoicesActive();

        this.updateStatus("Ready", "idle");
        this.resetUI();

        break;

      case "voice_set":

        this.isSwitchingVoice = false;
        this.activeVoice = msg.voiceName;

        if (msg.voiceName !== "custom") {
          this.activeSavedVoiceId = null;
        }

        this.el.voiceSelect.value =
          this.activeVoice;

        this.updateGalleryActive();
        this.updateSavedVoicesActive();

        this.updateStatus("Ready", "idle");
        this.resetUI();

        break;

      case "bundle_loaded":

        console.log(
          "ALFRED // Language bundle loaded"
        );

        break;

      case "loaded":

        this.isWorkerReady = true;
        this.isSwitchingVoice = false;

        this.setCloneStatus("", "");
        this.updateStatus("Ready", "idle");

        this.resetUI();

        break;

      case "audio_chunk":

        this.handleAudioChunk(
          msg.data,
          msg.metrics
        );

        break;

      case "stream_ended":

        this.handleStreamEnd();

        break;

      case "error":

        this.handleError(
          msg.error || "Unknown inference error"
        );

        break;
    }
  }

  /* LANGUAGE */

  changeLanguage() {

    if (!this.isWorkerReady || this.busy) return;

    this.isWorkerReady = false;
    this.customVoiceLoaded = false;
    this.activeSavedVoiceId = null;
    this.activeVoice = null;

    this.updateStatus(
      "Loading language…",
      "loading"
    );

    this.resetUI();

    this.worker.postMessage({
      type: "set_language",
      data: {
        language: this.el.langSelect.value
      }
    });
  }

  /* SELECT VOICE */

  selectVoice(voice) {

    if (!this.isWorkerReady || this.busy) return;

    if (
      voice === "custom" &&
      !this.customVoiceLoaded
    ) return;

    this.isSwitchingVoice = true;

    this.updateStatus(
      "Preparing voice…",
      "loading"
    );

    this.resetUI();

    this.worker.postMessage({
      type: "set_voice",
      data: {
        voiceName: voice
      }
    });
  }

  /* MICROPHONE */

  async toggleRecording() {

    if (this.isRecording) {
      this.stopRecording();
      return;
    }

    if (!this.isWorkerReady || this.busy) return;

    let stream = null;

    try {

      this.isRecording = true;
      this.resetUI();

      stream = await navigator.mediaDevices
        .getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true
          }
        });

      this.recordedChunks = [];
      this.recordingSeconds = 0;

      const mimeType = this.getSupportedMime();

      this.mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      this.mediaRecorder.ondataavailable = event => {

        if (event.data.size > 0) {
          this.recordedChunks.push(event.data);
        }
      };

      this.mediaRecorder.onstop = async () => {

        stream.getTracks().forEach(track => {
          track.stop();
        });

        clearInterval(this.recordingTimer);

        this.isRecording = false;
        this.el.recTimer.hidden = true;
        this.el.recordLabel.textContent = "Record";

        this.el.btnRecord.classList.remove(
          "is-recording"
        );

        const blob = new Blob(
          this.recordedChunks,
          {
            type: this.mediaRecorder.mimeType
          }
        );

        await this.processVoiceClip(blob);
      };

      this.mediaRecorder.start(100);

      this.el.recordLabel.textContent = "Stop";
      this.el.recTimer.textContent = "0:00";
      this.el.recTimer.hidden = false;

      this.el.btnRecord.classList.add(
        "is-recording"
      );

      this.setCloneStatus("Recording…", "");

      this.recordingTimer = setInterval(() => {

        this.recordingSeconds++;

        this.el.recTimer.textContent =
          "0:" +
          String(this.recordingSeconds)
            .padStart(2, "0");

        if (
          this.recordingSeconds >=
          MAX_VOICE_SECONDS
        ) {
          this.stopRecording();
        }

      }, 1000);

    } catch (error) {

      if (stream) {
        stream.getTracks().forEach(track => {
          track.stop();
        });
      }

      this.isRecording = false;

      this.setCloneStatus(
        "Microphone error: " + error.message,
        "error"
      );

      this.resetUI();
    }
  }

  stopRecording() {

    if (
      this.mediaRecorder &&
      this.mediaRecorder.state === "recording"
    ) {
      this.mediaRecorder.stop();
    }
  }

  getSupportedMime() {

    const formats = [
      "audio/mp4",
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus"
    ];

    for (const format of formats) {

      if (
        MediaRecorder.isTypeSupported &&
        MediaRecorder.isTypeSupported(format)
      ) {
        return format;
      }
    }

    return "";
  }

  /* AUDIO UPLOAD */

  async handleFileUpload(event) {

    const file = event.target.files?.[0];

    event.target.value = "";

    if (!file) return;

    if (!this.isWorkerReady || this.busy) {

      this.setCloneStatus(
        "Engine unavailable or busy",
        "error"
      );

      return;
    }

    console.log(
      "ALFRED // Audio selected:",
      file.name,
      file.size,
      "bytes"
    );

    this.setCloneStatus(
      "Reading " + file.name + "…",
      ""
    );

    await this.processVoiceClip(file);
  }

  /* DECODE AND ENCODE VOICE */

  async processVoiceClip(blob) {

    this.isEncoding = true;
    this.isLoadingSavedVoice = false;
    this.resetUI();

    try {

      if (!blob.size) {
        throw new Error("Audio file is empty");
      }

      if (blob.size > 25 * 1024 * 1024) {

        throw new Error(
          "File too large. Use a short voice sample."
        );
      }

      this.setCloneStatus(
        "Decoding audio…",
        ""
      );

      const OfflineContext =
        window.OfflineAudioContext ||
        window.webkitOfflineAudioContext;

      if (!OfflineContext) {
        throw new Error("Audio decoding unavailable");
      }

      const decoder = new OfflineContext(
        1,
        1,
        SAMPLE_RATE
      );

      const bytes = await blob.arrayBuffer();

      const decoded =
        await decoder.decodeAudioData(bytes);

      if (decoded.duration < 0.5) {

        throw new Error(
          "Voice sample is too short"
        );
      }

      this.setCloneStatus(
        "Preparing voice sample…",
        ""
      );

      const duration = Math.min(
        decoded.duration,
        MAX_VOICE_SECONDS
      );

      const length = Math.max(
        1,
        Math.floor(duration * SAMPLE_RATE)
      );

      const renderer = new OfflineContext(
        1,
        length,
        SAMPLE_RATE
      );

      const source = renderer.createBufferSource();

      source.buffer = decoded;
      source.connect(renderer.destination);
      source.start(0);

      const rendered =
        await renderer.startRendering();

      const pcm = new Float32Array(
        rendered.getChannelData(0)
      );

      this.lastClonedPCM =
        new Float32Array(pcm);

      this.setCloneStatus(
        "Encoding voice characteristics…",
        ""
      );

      this.updateStatus(
        "Preparing voice encoder…",
        "loading"
      );

      console.log(
        "ALFRED // Voice sample:",
        (pcm.length / SAMPLE_RATE).toFixed(2),
        "seconds"
      );

      this.worker.postMessage(
        {
          type: "encode_voice",
          data: {
            audio: pcm
          }
        },
        [pcm.buffer]
      );

    } catch (error) {

      this.isEncoding = false;

      this.setCloneStatus(
        "Audio error: " + error.message,
        "error"
      );

      this.updateStatus("Audio upload failed", "error");
      this.resetUI();
    }
  }

  /* INDEXEDDB */

  openDB() {

    return new Promise((resolve, reject) => {

      const request = indexedDB.open(
        DB_NAME,
        DB_VERSION
      );

      request.onupgradeneeded = () => {

        const db = request.result;

        if (!db.objectStoreNames.contains(STORE_NAME)) {

          db.createObjectStore(
            STORE_NAME,
            {
              keyPath: "id",
              autoIncrement: true
            }
          );
        }
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  }

  async saveVoice(name) {

    if (!this.lastClonedPCM) return;

    const db = await this.openDB();

    try {

      await new Promise((resolve, reject) => {

        const tx = db.transaction(
          STORE_NAME,
          "readwrite"
        );

        tx.objectStore(STORE_NAME).add({
          name,
          pcm: this.lastClonedPCM,
          duration: (
            this.lastClonedPCM.length /
            SAMPLE_RATE
          ).toFixed(1),
          date: new Date().toISOString()
        });

        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });

    } finally {
      db.close();
    }

    await this.loadSavedVoices();
  }

  async deleteSavedVoice(id) {

    if (this.busy) return;

    try {

      const db = await this.openDB();

      try {

        await new Promise((resolve, reject) => {

          const tx = db.transaction(
            STORE_NAME,
            "readwrite"
          );

          tx.objectStore(STORE_NAME).delete(id);

          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });

      } finally {
        db.close();
      }

      if (this.activeSavedVoiceId === id) {
        this.activeSavedVoiceId = null;
      }

      await this.loadSavedVoices();

    } catch (error) {

      this.setCloneStatus(
        "Delete failed: " + error.message,
        "error"
      );
    }
  }

  async loadSavedVoices() {

    try {

      const db = await this.openDB();

      let voices;

      try {

        voices = await new Promise(
          (resolve, reject) => {

            const request = db
              .transaction(STORE_NAME, "readonly")
              .objectStore(STORE_NAME)
              .getAll();

            request.onsuccess = () => {
              resolve(request.result);
            };

            request.onerror = () => {
              reject(request.error);
            };
          }
        );

      } finally {
        db.close();
      }

      this.renderSavedVoices(voices);

    } catch (error) {

      console.warn(
        "ALFRED // Voice storage unavailable",
        error.message
      );
    }
  }

  renderSavedVoices(voices) {

    this.el.savedVoicesList.innerHTML = "";

    if (!voices.length) {

      this.el.savedEmpty.style.display = "block";

      this.el.savedVoicesList.appendChild(
        this.el.savedEmpty
      );

      return;
    }

    const list = document.createElement("div");

    list.className = "saved-list";

    for (const voice of voices) {

      const item = document.createElement("div");

      item.className = "saved-item";
      item.dataset.id = voice.id;

      const dot = document.createElement("div");
      dot.className = "saved-item__dot";

      const info = document.createElement("div");
      info.className = "saved-item__info";

      const name = document.createElement("div");
      name.className = "saved-item__name";
      name.textContent = voice.name;

      const meta = document.createElement("div");
      meta.className = "saved-item__meta";

      meta.textContent =
        voice.duration + "s · " +
        new Date(voice.date).toLocaleDateString();

      const remove = document.createElement("button");

      remove.className = "saved-item__delete";
      remove.textContent = "×";
      remove.title = "Delete voice";

      remove.addEventListener("click", event => {

        event.stopPropagation();
        this.deleteSavedVoice(voice.id);
      });

      info.append(name, meta);
      item.append(dot, info, remove);

      item.addEventListener("click", () => {
        this.loadSavedVoice(voice);
      });

      list.appendChild(item);
    }

    this.el.savedVoicesList.appendChild(list);

    this.updateSavedVoicesActive();
  }

  async loadSavedVoice(voice) {

    if (!this.isWorkerReady || this.busy) return;

    this.isEncoding = true;
    this.isLoadingSavedVoice = true;
    this.activeSavedVoiceId = voice.id;

    this.setCloneStatus(
      'Loading "' + voice.name + '"…',
      ""
    );

    this.updateStatus(
      "Preparing saved voice…",
      "loading"
    );

    this.resetUI();

    try {

      const pcm = new Float32Array(voice.pcm);

      this.lastClonedPCM =
        new Float32Array(pcm);

      this.worker.postMessage(
        {
          type: "encode_voice",
          data: {
            audio: pcm
          }
        },
        [pcm.buffer]
      );

    } catch (error) {

      this.handleError(error.message);
    }
  }

  updateSavedVoicesActive() {

    this.el.savedVoicesList
      .querySelectorAll(".saved-item")
      .forEach(item => {

        item.classList.toggle(
          "is-active",
          this.activeVoice === "custom" &&
          Number(item.dataset.id) ===
            this.activeSavedVoiceId
        );
      });
  }

  /* SAVE MODAL */

  openSaveModal() {

    this.el.saveInput.value = "";

    this.el.saveModal.classList.add(
      "is-open"
    );
  }

  closeSaveModal() {

    this.el.saveModal.classList.remove(
      "is-open"
    );
  }

  async confirmSaveVoice() {

    const name =
      this.el.saveInput.value.trim() ||
      "Alfred";

    this.el.saveConfirm.disabled = true;

    try {

      await this.saveVoice(name);

      this.closeSaveModal();

      this.setCloneStatus(
        "Voice saved ✓",
        "ready"
      );

    } catch (error) {

      this.setCloneStatus(
        "Save failed: " + error.message,
        "error"
      );

    } finally {

      this.el.saveConfirm.disabled = false;
    }
  }

  /* BUILT-IN VOICES */

  buildGallery(voices) {

    this.el.voiceGallery.innerHTML = "";

    for (const voice of voices) {

      const persona = VOICE_PERSONAS[voice];

      const card = document.createElement("div");

      card.className = "voice-card";
      card.dataset.voice = voice;

      const avatar = document.createElement("div");
      avatar.className = "voice-card__avatar";
      avatar.textContent =
        voice.slice(0, 2).toUpperCase();

      const name = document.createElement("div");
      name.className = "voice-card__name";
      name.textContent = persona?.label || voice;

      const desc = document.createElement("div");
      desc.className = "voice-card__desc";
      desc.textContent = persona?.desc || "";

      card.append(avatar, name, desc);

      card.addEventListener("click", () => {
        this.selectVoice(voice);
      });

      this.el.voiceGallery.appendChild(card);
    }

    this.updateGalleryActive();
  }

  populateVoices(voices, defaultVoice) {

    this.el.voiceSelect.innerHTML = "";

    for (const voice of voices) {

      const option = document.createElement("option");

      option.value = voice;
      option.textContent =
        VOICE_PERSONAS[voice]?.label || voice;

      this.el.voiceSelect.appendChild(option);
    }

    if (this.customVoiceLoaded) {
      this.addCustomToDropdown();
    }

    this.activeVoice =
      this.customVoiceLoaded
        ? "custom"
        : defaultVoice || voices[0] || "";

    this.el.voiceSelect.value = this.activeVoice;

    this.updateGalleryActive();
  }

  addCustomToDropdown() {

    const exists = [
      ...this.el.voiceSelect.options
    ].some(option => option.value === "custom");

    if (exists) return;

    const option = document.createElement("option");

    option.value = "custom";
    option.textContent = "★ Cloned Voice";

    this.el.voiceSelect.prepend(option);
  }

  updateGalleryActive() {

    this.el.voiceGallery
      .querySelectorAll(".voice-card")
      .forEach(card => {

        card.classList.toggle(
          "is-active",
          card.dataset.voice === this.activeVoice
        );
      });
  }

  /* SPEECH GENERATION */

  async generate() {

    if (!this.isWorkerReady || this.busy) return;

    const text = this.el.textInput.value.trim();

    if (!text) return;

    if (text.length > 1000) {

      this.updateStatus(
        "Use 1,000 characters or fewer",
        "error"
      );

      return;
    }

    this.isGenerating = true;
    this.deferStreamEnd = false;
    this.currentChunks = [];
    this.rtfMovingAvg = 0;

    this.resetUI();

    try {

      this.updateStatus(
        "Initializing audio…",
        "loading"
      );

      await this.ensureAudioContext();

      if (!this.isGenerating) return;

      this.player.reset();

      this.generationStartTime =
        performance.now();

      if (this.lastAudioUrl) {

        URL.revokeObjectURL(
          this.lastAudioUrl
        );

        this.lastAudioUrl = null;
      }

      this.el.btnDownload.disabled = true;
      this.el.statTTFB.textContent = "—";
      this.el.statRTFx.textContent = "—";

      this.updateStatus(
        "Generating speech…",
        "running"
      );

      this.worker.postMessage({
        type: "generate",
        data: {
          text,
          voice:
            this.el.voiceSelect.value ||
            undefined
        }
      });

    } catch (error) {

      this.handleError(error.message);
    }
  }

  /* RECEIVE GENERATED AUDIO */

  handleAudioChunk(data, metrics) {

    if (
      !this.isGenerating ||
      this.isStopping ||
      !this.player
    ) return;

    const pcm = new Float32Array(data);

    if (!pcm.length) return;

    const firstChunk =
      this.currentChunks.length === 0;

    this.currentChunks.push(pcm);

    let playbackPCM = pcm;

    if (
      this.audioContext.sampleRate !== SAMPLE_RATE
    ) {

      playbackPCM = this.resamplePCM(
        pcm,
        SAMPLE_RATE,
        this.audioContext.sampleRate
      );
    }

    this.player.playAudio(playbackPCM);

    if (firstChunk) {

      this.el.statTTFB.textContent =
        Math.round(
          performance.now() -
          this.generationStartTime
        );
    }

    if (
      metrics?.genTimeSec > 0 &&
      metrics?.chunkDuration > 0 &&
      !metrics?.isSilence
    ) {

      const rtf =
        metrics.chunkDuration /
        metrics.genTimeSec;

      this.rtfMovingAvg =
        this.rtfMovingAvg === 0
          ? rtf
          : this.rtfMovingAvg * 0.7 +
            rtf * 0.3;

      this.el.statRTFx.textContent =
        this.rtfMovingAvg.toFixed(2) + "x";
    }

    this.updateStatus(
      "Generating and buffering…",
      "running"
    );
  }

  /* SAMPLE RATE CONVERSION */

  resamplePCM(input, fromRate, toRate) {

    if (fromRate === toRate) return input;

    const ratio = fromRate / toRate;

    const length = Math.max(
      1,
      Math.round(input.length / ratio)
    );

    const output = new Float32Array(length);

    for (let i = 0; i < length; i++) {

      const position = i * ratio;

      const left = Math.min(
        input.length - 1,
        Math.floor(position)
      );

      const right = Math.min(
        input.length - 1,
        left + 1
      );

      const fraction = position - left;

      output[i] =
        input[left] * (1 - fraction) +
        input[right] * fraction;
    }

    return output;
  }

  /* GENERATION COMPLETE */

  handleStreamEnd() {

    if (this.isStopping) {

      this.isStopping = false;
      this.isGenerating = false;
      this.isPlaying = false;
      this.deferStreamEnd = false;

      this.updateStatus("Stopped", "idle");
      this.resetUI();

      return;
    }

    if (!this.isGenerating) return;

    this.isGenerating = false;

    if (!this.currentChunks.length) {

      this.updateStatus(
        "No audio generated",
        "error"
      );

      this.resetUI();
      return;
    }

    this.deferStreamEnd = true;
    this.isPlaying = true;

    this.updateStatus(
      "Audio ready. Starting playback…",
      "running"
    );

    this.resetUI();

    this.player.notifyStreamEnded();

    console.log(
      "ALFRED // Complete response buffered"
    );
  }

  /* PLAYBACK COMPLETE */

  finalizePlayback() {

    this.isGenerating = false;
    this.isPlaying = false;
    this.deferStreamEnd = false;

    try {

      this.buildDownloadBlob();

      this.updateStatus(
        "Ready",
        "idle"
      );

    } catch (error) {

      this.updateStatus(
        "Audio export failed",
        "error"
      );

      console.error(error);
    }

    this.resetUI();
  }

  /* STOP */

  stop() {

    const wasGenerating = this.isGenerating;

    this.deferStreamEnd = false;
    this.isGenerating = false;
    this.isPlaying = false;

    this.currentChunks = [];

    if (this.player) {
      this.player.reset();
    }

    if (wasGenerating) {

      this.isStopping = true;

      this.worker.postMessage({
        type: "stop"
      });

      this.updateStatus(
        "Stopping generation…",
        "loading"
      );

    } else {

      this.isStopping = false;

      this.updateStatus(
        "Stopped",
        "idle"
      );
    }

    this.resetUI();
  }

  /* WAV EXPORT */

  buildDownloadBlob() {

    if (!this.currentChunks.length) return;

    const totalSamples =
      this.currentChunks.reduce(
        (sum, chunk) => sum + chunk.length,
        0
      );

    const merged =
      new Float32Array(totalSamples);

    let offset = 0;

    for (const chunk of this.currentChunks) {

      merged.set(chunk, offset);
      offset += chunk.length;
    }

    const wav = this.float32ToWav(
      merged,
      SAMPLE_RATE
    );

    if (this.lastAudioUrl) {

      URL.revokeObjectURL(
        this.lastAudioUrl
      );
    }

    this.lastAudioUrl = URL.createObjectURL(
      new Blob(
        [wav],
        { type: "audio/wav" }
      )
    );

    this.currentChunks = [];

    this.el.btnDownload.disabled = false;
  }

  downloadAudio() {

    if (!this.lastAudioUrl) return;

    const link = document.createElement("a");

    link.href = this.lastAudioUrl;
    link.download = "alfred-speech.wav";

    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  float32ToWav(samples, sampleRate) {

    const buffer = new ArrayBuffer(
      44 + samples.length * 2
    );

    const view = new DataView(buffer);

    const write = (offset, text) => {

      for (let i = 0; i < text.length; i++) {

        view.setUint8(
          offset + i,
          text.charCodeAt(i)
        );
      }
    };

    write(0, "RIFF");

    view.setUint32(
      4,
      36 + samples.length * 2,
      true
    );

    write(8, "WAVE");
    write(12, "fmt ");

    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);

    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);

    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);

    write(36, "data");

    view.setUint32(
      40,
      samples.length * 2,
      true
    );

    for (let i = 0; i < samples.length; i++) {

      const sample = Math.max(
        -1,
        Math.min(1, samples[i])
      );

      view.setInt16(
        44 + i * 2,
        sample < 0
          ? sample * 32768
          : sample * 32767,
        true
      );
    }

    return buffer;
  }

  /* ERROR HANDLING */

  handleError(message) {

    console.error(
      "ALFRED // " + message
    );

    this.isGenerating = false;
    this.isPlaying = false;
    this.isEncoding = false;
    this.isSwitchingVoice = false;
    this.isStopping = false;

    this.deferStreamEnd = false;
    this.isLoadingSavedVoice = false;

    if (this.player) {
      this.player.reset();
    }

    this.updateStatus(
      "Error: " + message,
      "error"
    );

    this.setCloneStatus(
      message,
      "error"
    );

    this.resetUI();
  }

  /* INTERFACE STATE */

  resetUI() {

    const disabled =
      !this.isWorkerReady || this.busy;

    this.el.btnGenerate.disabled = disabled;

    this.el.btnGenerate.classList.toggle(
      "is-loading",
      this.isGenerating ||
      this.isEncoding ||
      this.isSwitchingVoice ||
      this.isStopping ||
      !this.isWorkerReady
    );

    this.el.btnRecord.disabled =
      this.isRecording ? false : disabled;

    this.el.btnUpload.disabled = disabled;
    this.el.voiceSelect.disabled = disabled;
    this.el.langSelect.disabled = disabled;

    this.el.voiceGallery.classList.toggle(
      "is-disabled",
      disabled
    );

    this.el.btnStop.style.display =
      this.isGenerating || this.isPlaying
        ? "flex"
        : "none";

    const label = this.el.btnGenerate
      .querySelector(".btn-text");

    if (label) {

      label.textContent =
        this.isStopping ? "Stopping…" :
        this.isGenerating ? "Generating…" :
        this.isPlaying ? "Playing Audio…" :
        this.isEncoding ? "Encoding Voice…" :
        !this.isWorkerReady ? "Loading Engine…" :
        this.isSwitchingVoice ? "Preparing Voice…" :
        "Generate Audio";
    }
  }

  setLoading(loading) {

    this.el.btnGenerate.classList.toggle(
      "is-loading",
      loading
    );

    this.el.btnGenerate.disabled =
      loading || this.busy || !this.isWorkerReady;
  }

  updateStatus(text, state) {

    this.el.statusText.textContent = text;

    this.el.statusDot.className =
      "status-indicator__dot";

    if (state === "idle") {

      this.el.statusDot.classList.add(
        "is-ready"
      );

    } else if (
      state === "running" ||
      state === "loading"
    ) {

      this.el.statusDot.classList.add(
        "is-running"
      );

    } else if (state === "error") {

      this.el.statusDot.classList.add(
        "is-error"
      );
    }
  }

  setCloneStatus(text, state) {

    this.el.cloneStatus.textContent = text;

    this.el.cloneStatus.className =
      "clone__status";

    if (state === "ready") {

      this.el.cloneStatus.classList.add(
        "is-ready"
      );

    } else if (state === "error") {

      this.el.cloneStatus.classList.add(
        "is-error"
      );
    }
  }

  /* WAVEFORM */

  setupWaveform() {

    const canvas = this.el.waveform;

    const ctx = canvas.getContext("2d");

    if (!ctx) return;

    let width = 0;
    let height = 0;

    const resize = () => {

      const rect =
        canvas.getBoundingClientRect();

      const dpr = Math.min(
        window.devicePixelRatio || 1,
        2
      );

      width = rect.width;
      height = rect.height;

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);

      ctx.setTransform(
        dpr, 0, 0, dpr, 0, 0
      );
    };

    resize();

    window.addEventListener(
      "resize",
      resize
    );

    let previousFrame = 0;

    const draw = timestamp => {

      requestAnimationFrame(draw);

      if (document.hidden) return;

      // Limit rendering to approximately 24 FPS.
      if (timestamp - previousFrame < 42) {
        return;
      }

      previousFrame = timestamp;

      ctx.clearRect(0, 0, width, height);

      if (!this.player || !this.isPlaying) {

        ctx.strokeStyle =
          "rgba(245,197,66,0.2)";

        ctx.beginPath();
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        ctx.stroke();

        return;
      }

      const data =
        this.player.getTimeDomainData();

      ctx.strokeStyle =
        "rgba(245,197,66,0.8)";

      ctx.lineWidth = 1.5;
      ctx.beginPath();

      for (let i = 0; i < data.length; i++) {

        const x =
          i / Math.max(1, data.length - 1) *
          width;

        const y =
          data[i] / 128 *
          height / 2;

        if (i === 0) {

          ctx.moveTo(x, y);

        } else {

          ctx.lineTo(x, y);
        }
      }

      ctx.stroke();
    };

    requestAnimationFrame(draw);
  }
}

/* ==========================================
   SYSTEM BOOT
========================================== */

new PocketVoice();
