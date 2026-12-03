/* ==========================================
   ALFRED // SPEECH CONTROLLER
   BUILD 52
   CONVERSATIONAL INTELLIGENCE
========================================== */

import {
  PCMPlayerWorklet as PCMPlayer
} from "./PCMPlayerWorklet.js?v=50";

import {
  AlfredConversation
} from "./conversation.js";

const BUILD = 52;
const SAMPLE_RATE = 24000;
const DB_NAME = "pocket-voice-db";
const DB_VERSION = 1;
const STORE_NAME = "voices";
const MAX_VOICE_SECONDS = 10;

const VOICE_PERSONAS = {
  alba: ["Alba", "Warm British narrator"],
  charles: ["Charles", "Deep and commanding"],
  anna: ["Anna", "Clear American voice"],
  eve: ["Eve", "Crisp and precise"],
  liam: ["Liam", "Measured storyteller"],
  olivia: ["Olivia", "Expressive performer"],
  noah: ["Noah", "Thoughtful and composed"],
  maya: ["Maya", "Bright and energetic"],
  jean: ["Jean", "Deep French baritone"],
  sam: ["Sam", "Relaxed and natural"]
};

class PocketVoice {

  constructor() {

    Object.assign(this, {
      worker: null,
      player: null,
      audioContext: null,

      conversation: new AlfredConversation(),

      isWorkerReady: false,
      isThinking: false,
      isGenerating: false,
      isPlaying: false,
      isEncoding: false,
      isSwitchingVoice: false,
      isRecording: false,
      isStopping: false,

      mediaRecorder: null,
      recordedChunks: [],
      recordingTimer: null,
      recordingSeconds: 0,

      customVoiceLoaded: false,
      lastClonedPCM: null,
      isLoadingSavedVoice: false,
      activeSavedVoiceId: null,
      activeVoice: null,

      currentChunks: [],
      lastAudioUrl: null,
      deferStreamEnd: false,
      generationStartTime: 0,
      rtfMovingAvg: 0,
      builtinVoices: [],
      turn: 0
    });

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
    this.setupConversationInterface();
    this.bindEvents();
    this.setupWaveform();
    this.loadSavedVoices();
    this.init();

    console.log("ALFRED // BUILD " + BUILD);
  }

  /* SYSTEM STATE */

  get busy() {
    return (
      this.isThinking ||
      this.isGenerating ||
      this.isPlaying ||
      this.isEncoding ||
      this.isSwitchingVoice ||
      this.isRecording ||
      this.isStopping
    );
  }

  /* CONVERSATION INTERFACE */

  setupConversationInterface() {

    const reply = document.createElement("div");

    reply.style.cssText = `
      white-space:pre-wrap;
      padding:14px;
      margin:10px 0;
      border:1px solid #555;
      border-radius:8px;
      line-height:1.6;
    `;

    reply.hidden = true;

    reply.setAttribute("aria-live", "polite");

    this.el.textInput.insertAdjacentElement(
      "afterend",
      reply
    );

    this.reply = reply;

    const mode = document.createElement("label");
    const check = document.createElement("input");

    check.type = "checkbox";
    check.checked = true;

    mode.append(
      check,
      " Conversation mode"
    );

    reply.insertAdjacentElement(
      "afterend",
      mode
    );

    this.chatMode = check;

    this.el.textInput.placeholder =
      "Speak to Alfred...";

    this.chatMode.onchange = () => {
      this.resetUI();
    };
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
    `;

    const clear = document.createElement("button");
    const logs = document.createElement("div");

    clear.textContent = "Clear";

    clear.onclick = () => {
      logs.replaceChildren();
    };

    panel.append(
      "ALFRED // DEBUG CONSOLE",
      clear,
      logs
    );

    document.body.append(panel);

    for (const type of ["log", "warn", "error"]) {

      const original = console[type].bind(console);

      console[type] = (...args) => {

        original(...args);

        const line = document.createElement("div");

        line.textContent =
          new Date().toLocaleTimeString() +
          " " +
          args.map(value => {

            if (value instanceof Error) {
              return value.message;
            }

            if (typeof value === "object") {
              try {
                return JSON.stringify(value);
              } catch {
                return String(value);
              }
            }

            return String(value);

          }).join(" ");

        logs.append(line);

        while (logs.children.length > 200) {
          logs.firstChild.remove();
        }

        panel.scrollTop = panel.scrollHeight;
      };
    }

    window.addEventListener(
      "error",
      event => console.error(event.message)
    );

    window.addEventListener(
      "unhandledrejection",
      event => console.error(event.reason)
    );
  }

  /* EVENTS */

  bindEvents() {

    const e = this.el;

    e.fileUpload.removeAttribute("accept");

    e.btnRecord.onclick =
      () => this.toggleRecording();

    e.btnUpload.onclick = () => {

      if (!this.busy && this.isWorkerReady) {
        e.fileUpload.click();
      }
    };

    e.fileUpload.onchange =
      event => this.handleFileUpload(event);

    e.textInput.oninput =
      () => this.updateCharacterCount();

    document.querySelectorAll(".sample-pill")
      .forEach(button => {

        button.onclick = () => {

          e.textInput.value =
            button.dataset.text || "";

          this.updateCharacterCount();
        };
      });

    e.btnGenerate.onclick =
      () => this.generate();

    e.btnStop.onclick =
      () => this.stop();

    e.langSelect.onchange =
      () => this.changeLanguage();

    e.voiceSelect.onchange =
      () => this.selectVoice(e.voiceSelect.value);

    e.btnDownload.onclick =
      () => this.downloadAudio();

    e.saveCancel.onclick =
      () => this.closeSaveModal();

    e.saveConfirm.onclick =
      () => this.confirmSaveVoice();

    e.saveInput.onkeydown = event => {

      if (event.key === "Enter") {
        this.confirmSaveVoice();
      }

      if (event.key === "Escape") {
        this.closeSaveModal();
      }
    };
  }

  updateCharacterCount() {

    this.el.charCount.textContent =
      this.el.textInput.value.length;
  }

  /* INITIALIZE INFERENCE */

  async init() {

    this.isWorkerReady = false;

    this.updateStatus(
      "Initializing engine...",
      "loading"
    );

    this.setCloneStatus(
      "Loading speech models...",
      ""
    );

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
          event.message ||
          "Inference engine failed"
        );
      };

      this.worker._flushPendingOutbound?.();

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
        throw new Error("Web Audio unavailable");
      }

      if (navigator.audioSession) {
        try {
          navigator.audioSession.type = "playback";
        } catch {}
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
            "Alfred speaking...",
            "running"
          );

          this.resetUI();
        }
      );

      this.player.addEventListener(
        "buffering",
        () => {

          if (this.busy) {

            this.updateStatus(
              "Buffering audio...",
              "loading"
            );
          }
        }
      );

      this.player.addEventListener(
        "playbackResumed",
        () => {

          this.updateStatus(
            "Alfred speaking...",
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
  }

  /* WORKER EVENTS */

  handleWorkerMessage(msg) {

    if (!msg?.type) return;

    switch (msg.type) {

      case "status":

        if (
          !this.isPlaying &&
          !this.deferStreamEnd &&
          !this.isStopping &&
          !this.isThinking &&
          !(this.isGenerating && msg.state === "idle")
        ) {

          this.updateStatus(
            msg.status || "Processing...",
            msg.state
          );
        }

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
          msg.error || "Inference error"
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
      "Loading language...",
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

  /* VOICE SELECTION */

  selectVoice(voice) {

    if (!this.isWorkerReady || this.busy) return;

    if (
      voice === "custom" &&
      !this.customVoiceLoaded
    ) return;

    this.isSwitchingVoice = true;

    this.updateStatus(
      "Preparing voice...",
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

  /* MICROPHONE RECORDING */

  async toggleRecording() {

    if (this.isRecording) {

      this.stopRecording();

      return;
    }

    if (!this.isWorkerReady || this.busy) return;

    let stream;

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

        if (event.data.size) {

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

      this.setCloneStatus("Recording...", "");

      this.recordingTimer = setInterval(() => {

        this.recordingSeconds++;

        this.el.recTimer.textContent =
          "0:" +
          String(this.recordingSeconds)
            .padStart(2, "0");

        if (
          this.recordingSeconds >= MAX_VOICE_SECONDS
        ) {

          this.stopRecording();
        }

      }, 1000);

    } catch (error) {

      stream?.getTracks().forEach(track => {
        track.stop();
      });

      this.isRecording = false;

      this.setCloneStatus(
        "Microphone error: " + error.message,
        "error"
      );

      this.resetUI();
    }
  }

  stopRecording() {

    if (this.mediaRecorder?.state === "recording") {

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

    return formats.find(format =>
      MediaRecorder.isTypeSupported?.(format)
    ) || "";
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

    await this.processVoiceClip(file);
  }

  /* VOICE ENCODING */

  async processVoiceClip(blob) {

    this.isEncoding = true;
    this.isLoadingSavedVoice = false;

    this.resetUI();

    try {

      if (
        !blob.size ||
        blob.size > 25 * 1024 * 1024
      ) {

        throw new Error("Invalid audio size");
      }

      this.setCloneStatus(
        "Decoding audio...",
        ""
      );

      const OfflineContext =
        window.OfflineAudioContext ||
        window.webkitOfflineAudioContext;

      if (!OfflineContext) {

        throw new Error(
          "Audio decoding unavailable"
        );
      }

      const decoder = new OfflineContext(
        1,
        1,
        SAMPLE_RATE
      );

      const decoded =
        await decoder.decodeAudioData(
          await blob.arrayBuffer()
        );

      if (decoded.duration < 0.5) {

        throw new Error(
          "Voice sample too short"
        );
      }

      const duration = Math.min(
        decoded.duration,
        MAX_VOICE_SECONDS
      );

      const renderer = new OfflineContext(
        1,
        Math.max(
          1,
          Math.floor(duration * SAMPLE_RATE)
        ),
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
        "Encoding voice characteristics...",
        ""
      );

      this.updateStatus(
        "Preparing voice encoder...",
        "loading"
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

      this.updateStatus(
        "Audio upload failed",
        "error"
      );

      this.resetUI();
    }
  }

  /* VOICE DATABASE */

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

      request.onsuccess =
        () => resolve(request.result);

      request.onerror =
        () => reject(request.error);
    });
  }

  async writeDB(action) {

    const db = await this.openDB();

    try {

      await new Promise((resolve, reject) => {

        const tx = db.transaction(
          STORE_NAME,
          "readwrite"
        );

        action(tx.objectStore(STORE_NAME));

        tx.oncomplete = resolve;

        tx.onerror =
          () => reject(tx.error);

        tx.onabort =
          () => reject(tx.error);
      });

    } finally {

      db.close();
    }
  }

  async saveVoice(name) {

    if (!this.lastClonedPCM) return;

    await this.writeDB(store => {

      store.add({
        name,
        pcm: this.lastClonedPCM,
        duration: (
          this.lastClonedPCM.length /
          SAMPLE_RATE
        ).toFixed(1),
        date: new Date().toISOString()
      });
    });

    await this.loadSavedVoices();
  }

  async deleteSavedVoice(id) {

    if (this.busy) return;

    try {

      await this.writeDB(store => {
        store.delete(id);
      });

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

            request.onsuccess =
              () => resolve(request.result);

            request.onerror =
              () => reject(request.error);
          }
        );

      } finally {

        db.close();
      }

      this.renderSavedVoices(voices);

    } catch (error) {

      console.warn(
        "Voice storage unavailable",
        error.message
      );
    }
  }

  node(tag, className, text) {

    const element = document.createElement(tag);

    element.className = className;

    if (text !== undefined) {

      element.textContent = text;
    }

    return element;
  }

  renderSavedVoices(voices) {

    const root = this.el.savedVoicesList;

    root.replaceChildren();

    if (!voices.length) {

      this.el.savedEmpty.style.display = "block";

      root.append(this.el.savedEmpty);

      return;
    }

    const list = this.node(
      "div",
      "saved-list"
    );

    for (const voice of voices) {

      const item = this.node(
        "div",
        "saved-item"
      );

      item.dataset.id = voice.id;

      const info = this.node(
        "div",
        "saved-item__info"
      );

      info.append(

        this.node(
          "div",
          "saved-item__name",
          voice.name
        ),

        this.node(
          "div",
          "saved-item__meta",
          voice.duration + "s · " +
          new Date(voice.date).toLocaleDateString()
        )
      );

      const remove = this.node(
        "button",
        "saved-item__delete",
        "×"
      );

      remove.title = "Delete voice";

      remove.onclick = event => {

        event.stopPropagation();

        this.deleteSavedVoice(voice.id);
      };

      item.append(
        this.node("div", "saved-item__dot"),
        info,
        remove
      );

      item.onclick = () => {
        this.loadSavedVoice(voice);
      };

      list.append(item);
    }

    root.append(list);

    this.updateSavedVoicesActive();
  }

  async loadSavedVoice(voice) {

    if (!this.isWorkerReady || this.busy) return;

    this.isEncoding = true;
    this.isLoadingSavedVoice = true;
    this.activeSavedVoiceId = voice.id;

    this.setCloneStatus(
      "Loading " + voice.name + "...",
      ""
    );

    this.updateStatus(
      "Preparing saved voice...",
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

    this.el.saveConfirm.disabled = true;

    try {

      await this.saveVoice(
        this.el.saveInput.value.trim() ||
        "Alfred"
      );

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

    this.el.voiceGallery.replaceChildren();

    for (const voice of voices) {

      const card = this.node(
        "div",
        "voice-card"
      );

      card.dataset.voice = voice;

      card.append(

        this.node(
          "div",
          "voice-card__avatar",
          voice.slice(0, 2).toUpperCase()
        ),

        this.node(
          "div",
          "voice-card__name",
          VOICE_PERSONAS[voice]?.[0] || voice
        ),

        this.node(
          "div",
          "voice-card__desc",
          VOICE_PERSONAS[voice]?.[1] || ""
        )
      );

      card.onclick = () => {
        this.selectVoice(voice);
      };

      this.el.voiceGallery.append(card);
    }

    this.updateGalleryActive();
  }

  populateVoices(voices, defaultVoice) {

    this.el.voiceSelect.replaceChildren();

    for (const voice of voices) {

      this.el.voiceSelect.add(
        new Option(
          VOICE_PERSONAS[voice]?.[0] || voice,
          voice
        )
      );
    }

    if (this.customVoiceLoaded) {

      this.addCustomToDropdown();
    }

    this.activeVoice =
      this.customVoiceLoaded
        ? "custom"
        : defaultVoice || voices[0] || "";

    this.el.voiceSelect.value =
      this.activeVoice;

    this.updateGalleryActive();
  }

  addCustomToDropdown() {

    const exists = Array.from(
      this.el.voiceSelect.options
    ).some(option => option.value === "custom");

    if (exists) return;

    this.el.voiceSelect.prepend(
      new Option(
        "★ Cloned Voice",
        "custom"
      )
    );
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

  /* ==========================================
     CONVERSATIONAL INTELLIGENCE
  ========================================== */

  async generate() {

    if (!this.isWorkerReady || this.busy) return;

    const message = this.el.textInput.value.trim();

    if (!message) return;

    if (message.length > 1000) {

      this.updateStatus(
        "Use 1,000 characters or fewer",
        "error"
      );

      return;
    }

    const turn = ++this.turn;

    this.isThinking = true;

    this.resetUI();

    try {

      this.updateStatus(
        "Initializing audio...",
        "loading"
      );

      await this.ensureAudioContext();

      if (turn !== this.turn) return;

      let text = message;

      if (this.chatMode.checked) {

        this.updateStatus(
          "Alfred is thinking...",
          "loading"
        );

        text = await this.conversation.ask(message);

        if (turn !== this.turn) return;

        this.reply.textContent =
          "Alfred: " + text;

        this.reply.hidden = false;

      } else {

        this.reply.hidden = true;
      }

      if (turn !== this.turn) return;

      this.player.reset();

      this.isThinking = false;
      this.isGenerating = true;

      this.deferStreamEnd = false;

      this.currentChunks = [];

      this.rtfMovingAvg = 0;

      this.generationStartTime =
        performance.now();

      if (this.lastAudioUrl) {

        URL.revokeObjectURL(
          this.lastAudioUrl
        );
      }

      this.lastAudioUrl = null;

      this.el.btnDownload.disabled = true;

      this.el.statTTFB.textContent = "—";
      this.el.statRTFx.textContent = "—";

      this.updateStatus(
        "Generating speech...",
        "running"
      );

      this.resetUI();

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

      if (turn === this.turn) {

        this.handleError(error.message);
      }
    }
  }

  /* AUDIO STREAM */

  handleAudioChunk(data, metrics) {

    if (
      !this.isGenerating ||
      this.isStopping ||
      !this.player
    ) return;

    const pcm = new Float32Array(data);

    if (!pcm.length) return;

    const firstChunk =
      !this.currentChunks.length;

    this.currentChunks.push(pcm);

    const playbackPCM = this.resamplePCM(
      pcm,
      SAMPLE_RATE,
      this.audioContext.sampleRate
    );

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
        this.rtfMovingAvg
          ? this.rtfMovingAvg * 0.7 + rtf * 0.3
          : rtf;

      this.el.statRTFx.textContent =
        this.rtfMovingAvg.toFixed(2) + "x";
    }

    this.updateStatus(
      "Generating and buffering...",
      "running"
    );
  }

  /* SAMPLE RATE CONVERSION */

  resamplePCM(input, fromRate, toRate) {

    if (fromRate === toRate) return input;

    const ratio = fromRate / toRate;

    const output = new Float32Array(
      Math.max(
        1,
        Math.round(input.length / ratio)
      )
    );

    for (let i = 0; i < output.length; i++) {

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

  /* STREAM COMPLETE */

  handleStreamEnd() {

    if (this.isStopping) {

      this.isStopping = false;
      this.isGenerating = false;
      this.isPlaying = false;
      this.deferStreamEnd = false;

      this.updateStatus(
        "Stopped",
        "idle"
      );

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
      "Audio ready. Starting playback...",
      "running"
    );

    this.resetUI();

    this.player.notifyStreamEnded();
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

    ++this.turn;

    this.conversation.stop();

    this.isThinking = false;

    const wasGenerating =
      this.isGenerating;

    this.deferStreamEnd = false;
    this.isGenerating = false;
    this.isPlaying = false;

    this.currentChunks = [];

    this.player?.reset();

    this.isStopping = wasGenerating;

    if (wasGenerating) {

      this.worker.postMessage({
        type: "stop"
      });

      this.updateStatus(
        "Stopping generation...",
        "loading"
      );

    } else {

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

    document.body.append(link);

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

    ++this.turn;

    this.conversation.stop();

    this.isThinking = false;
    this.isGenerating = false;
    this.isPlaying = false;
    this.isEncoding = false;
    this.isSwitchingVoice = false;
    this.isStopping = false;

    this.deferStreamEnd = false;
    this.isLoadingSavedVoice = false;

    this.player?.reset();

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

    const e = this.el;

    const disabled =
      !this.isWorkerReady || this.busy;

    e.btnGenerate.disabled = disabled;

    e.btnGenerate.classList.toggle(
      "is-loading",
      this.isThinking ||
      this.isGenerating ||
      this.isEncoding ||
      this.isSwitchingVoice ||
      this.isStopping ||
      !this.isWorkerReady
    );

    e.btnRecord.disabled =
      this.isRecording ? false : disabled;

    e.btnUpload.disabled = disabled;
    e.voiceSelect.disabled = disabled;
    e.langSelect.disabled = disabled;

    this.chatMode.disabled = disabled;

    e.voiceGallery.classList.toggle(
      "is-disabled",
      disabled
    );

    e.btnStop.style.display =
      this.isThinking ||
      this.isGenerating ||
      this.isPlaying
        ? "flex"
        : "none";

    const label = e.btnGenerate
      .querySelector(".btn-text");

    if (label) {

      label.textContent =
        this.isStopping
          ? "Stopping..."
        : this.isThinking
          ? "Thinking..."
        : this.isGenerating
          ? "Generating..."
        : this.isPlaying
          ? "Playing Audio..."
        : this.isEncoding
          ? "Encoding Voice..."
        : !this.isWorkerReady
          ? "Loading Engine..."
        : this.isSwitchingVoice
          ? "Preparing Voice..."
        : this.chatMode.checked
          ? "Talk to Alfred"
          : "Generate Audio";
    }
  }

  setLoading(loading) {

    this.el.btnGenerate.classList.toggle(
      "is-loading",
      loading
    );

    this.el.btnGenerate.disabled =
      loading ||
      this.busy ||
      !this.isWorkerReady;
  }

  updateStatus(text, state) {

    this.el.statusText.textContent = text;

    this.el.statusDot.className =
      "status-indicator__dot";

    const classes = {
      idle: "is-ready",
      running: "is-running",
      loading: "is-running",
      error: "is-error"
    };

    if (classes[state]) {

      this.el.statusDot.classList.add(
        classes[state]
      );
    }
  }

  setCloneStatus(text, state) {

    this.el.cloneStatus.textContent = text;

    this.el.cloneStatus.className =
      "clone__status";

    if (
      state === "ready" ||
      state === "error"
    ) {

      this.el.cloneStatus.classList.add(
        "is-" + state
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
    let previousFrame = 0;

    const resize = () => {

      const rect =
        canvas.getBoundingClientRect();

      const dpr = Math.min(
        window.devicePixelRatio || 1,
        2
      );

      width = rect.width;
      height = rect.height;

      canvas.width =
        Math.round(width * dpr);

      canvas.height =
        Math.round(height * dpr);

      ctx.setTransform(
        dpr, 0, 0, dpr, 0, 0
      );
    };

    resize();

    window.addEventListener(
      "resize",
      resize
    );

    const draw = timestamp => {

      requestAnimationFrame(draw);

      if (document.hidden) return;

      if (timestamp - previousFrame < 42) {

        return;
      }

      previousFrame = timestamp;

      ctx.clearRect(
        0,
        0,
        width,
        height
      );

      ctx.beginPath();

      if (!this.player || !this.isPlaying) {

        ctx.strokeStyle =
          "rgba(245,197,66,0.2)";

        ctx.moveTo(0, height / 2);

        ctx.lineTo(width, height / 2);

      } else {

        const data =
          this.player.getTimeDomainData();

        ctx.strokeStyle =
          "rgba(245,197,66,0.8)";

        ctx.lineWidth = 1.5;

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
      }

      ctx.stroke();
    };

    requestAnimationFrame(draw);
  }
}

/* ==========================================
   ALFRED // SYSTEM BOOT
========================================== */

new PocketVoice();
