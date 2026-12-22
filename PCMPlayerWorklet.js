
import { EventEmitter, CustomEvent } from './EventEmitter.js';

/* ==========================================
   ALFRED // AUDIO PLAYBACK ENGINE
   BUILD 50
   STABILIZED PCM PLAYBACK
========================================== */

export class PCMPlayerWorklet extends EventEmitter {

    constructor(audioContext, options = {}) {
        super();

        this.audioContext = audioContext;
        this.options = options;

        this.workletNode = null;
        this.isInitialized = false;
        this.isWorkletReady = false;

        this.playbackTime = 0;
        this.pendingChunks = [];
        this.pendingStreamEnd = false;

        this.streamId = 0;

        this.completeBeforePlayback =
            options.completeBeforePlayback !== false;

        this.minBufferMs = Math.max(
            this.completeBeforePlayback ? 2000 : 120,
            Math.min(4000, options.minBufferBeforePlaybackMs || (this.completeBeforePlayback ? 4000 : 350))
        );

        this.gainNode =
            this.audioContext.createGain();

        this.analyser =
            this.audioContext.createAnalyser();

        this.gainNode.connect(
            this.audioContext.destination
        );

        this.gainNode.connect(this.analyser);

        this.analyser.fftSize = 2048;

        this.metrics = {
            chunksPlayed: 0,
            underruns: 0,
            bufferLevel: 0,
            samplesPlayed: 0
        };

        this.initPromise = this.initialize();
    }

    /* INITIALIZATION */

    async initialize() {
        if (this.isInitialized) return;

        try {
            const sampleRate =
                this.audioContext.sampleRate;

            const minBufferSamples = Math.floor(
                this.minBufferMs * sampleRate / 1000
            );

            const processorCode = `
                class AlfredPCMProcessor
                    extends AudioWorkletProcessor {

                    constructor() {
                        super();

                        this.queue = [];
                        this.offset = 0;
                        this.buffered = 0;

                        this.streamId = 0;

                        this.minBufferSamples =
                            ${minBufferSamples};

                        this.completeBeforePlayback =
                            ${this.completeBeforePlayback};

                        this.isPlaying = false;
                        this.hasStarted = false;
                        this.streamEnded = false;
                        this.completed = false;

                        this.samplesPlayed = 0;
                        this.frameCount = 0;

                        this.port.onmessage = event => {
                            const message = event.data;

                            if (message.type === "reset") {
                                this.reset(message.streamId);
                                return;
                            }

                            if (
                                message.streamId !==
                                this.streamId
                            ) {
                                return;
                            }

                            switch (message.type) {

                                case "audio":
                                    this.addAudio(message.data);
                                    break;

                                case "stream-ended":
                                    this.streamEnded = true;
                                    break;

                                case "request-capacity":
                                    this.report();
                                    break;
                            }
                        };
                    }

                    send(type, payload = {}) {
                        this.port.postMessage({
                            type,
                            streamId: this.streamId,
                            ...payload
                        });
                    }

                    addAudio(data) {
                        if (!data || !data.length) return;

                        this.queue.push(data);
                        this.buffered += data.length;
                        this.completed = false;
                    }

                    report() {
                        this.send("capacity", {
                            buffered: this.buffered,
                            samplesPlayed: this.samplesPlayed,
                            isPlaying: this.isPlaying
                        });
                    }

                    canStart() {
                        if (this.buffered === 0) {
                            return false;
                        }

                        if (this.streamEnded) {
                            return true;
                        }

                        if (this.completeBeforePlayback) {
                            return false;
                        }

                        return this.buffered >=
                            this.minBufferSamples;
                    }

                    startPlayback() {
                        this.isPlaying = true;

                        if (!this.hasStarted) {
                            this.hasStarted = true;

                            this.send("playback-started", {
                                buffered: this.buffered,
                                audioTime: currentTime
                            });

                        } else {
                            this.send("playback-resumed", {
                                buffered: this.buffered
                            });
                        }
                    }

                    finishPlayback() {
                        if (this.completed) return;

                        this.completed = true;
                        this.isPlaying = false;

                        this.send("playback-complete", {
                            samplesPlayed: this.samplesPlayed
                        });

                        this.report();
                    }

                    process(inputs, outputs) {
                        const output = outputs[0];

                        if (!output || !output[0]) {
                            return true;
                        }

                        const channel = output[0];

                        channel.fill(0);

                        if (++this.frameCount % 64 === 0) {
                            this.report();
                        }

                        if (this.completed) {
                            return true;
                        }

                        if (
                            this.streamEnded &&
                            this.buffered === 0
                        ) {
                            this.finishPlayback();
                            return true;
                        }

                        if (!this.isPlaying) {
                            if (!this.canStart()) {
                                return true;
                            }

                            this.startPlayback();
                        }

                        let written = 0;

                        while (
                            written < channel.length &&
                            this.queue.length > 0
                        ) {
                            const chunk = this.queue[0];

                            const remaining =
                                chunk.length - this.offset;

                            const count = Math.min(
                                remaining,
                                channel.length - written
                            );

                            for (let i = 0; i < count; i++) {
                                channel[written + i] =
                                    chunk[this.offset + i];
                            }

                            this.offset += count;
                            written += count;

                            this.buffered -= count;
                            this.samplesPlayed += count;

                            if (this.offset >= chunk.length) {
                                this.queue.shift();
                                this.offset = 0;
                            }
                        }

                        if (this.buffered === 0) {

                            if (this.streamEnded) {
                                this.finishPlayback();

                            } else {
                                this.isPlaying = false;

                                this.send("underrun", {
                                    buffered: 0
                                });
                            }
                        }

                        return true;
                    }

                    reset(streamId) {
                        this.streamId = streamId;

                        this.queue = [];
                        this.offset = 0;
                        this.buffered = 0;

                        this.isPlaying = false;
                        this.hasStarted = false;
                        this.streamEnded = false;
                        this.completed = false;

                        this.samplesPlayed = 0;

                        this.report();
                    }
                }

                registerProcessor(
                    "alfred-pcm-processor",
                    AlfredPCMProcessor
                );
            `;

            const blob = new Blob(
                [processorCode],
                {
                    type: "application/javascript"
                }
            );

            const workletUrl =
                URL.createObjectURL(blob);

            try {
                await this.audioContext.audioWorklet
                    .addModule(workletUrl);

            } finally {
                URL.revokeObjectURL(workletUrl);
            }

            this.workletNode = new AudioWorkletNode(
                this.audioContext,
                "alfred-pcm-processor",
                {
                    numberOfInputs: 0,
                    numberOfOutputs: 1,
                    outputChannelCount: [1]
                }
            );

            this.workletNode.connect(this.gainNode);

            this.workletNode.port.onmessage = event => {
                this.handleWorkletMessage(event.data);
            };

            this.isInitialized = true;
            this.isWorkletReady = true;

            this.workletNode.port.postMessage({
                type: "reset",
                streamId: this.streamId
            });

            this.processPendingChunks();

            console.log(
                "ALFRED // AUDIO ENGINE BUILD 50"
            );

            console.log(
                "ALFRED // STABLE PLAYBACK ENABLED"
            );

        } catch (error) {
            console.error(
                "ALFRED // Audio initialization failed:",
                error.message
            );

            throw error;
        }
    }

    /* WORKLET MESSAGES */

    handleWorkletMessage(data) {
        if (data.streamId !== this.streamId) {
            return;
        }

        switch (data.type) {

            case "capacity":

                this.handleCapacityUpdate(data);

                break;

            case "underrun":

                this.metrics.underruns++;

                console.warn(
                    "ALFRED // Rebuffering audio"
                );

                this.emit("buffering", {
                    bufferedSamples: data.buffered
                });

                break;

            case "playback-started":

                console.log(
                    "ALFRED // Playback started"
                );

                this.emit("firstPlayback", {
                    startTime:
                        this.audioContext.currentTime,

                    bufferedSamples:
                        data.buffered
                });

                break;

            case "playback-resumed":

                this.emit("playbackResumed", {
                    bufferedSamples:
                        data.buffered
                });

                break;

            case "playback-complete":

                this.metrics.samplesPlayed =
                    data.samplesPlayed || 0;

                this.metrics.bufferLevel = 0;

                console.log(
                    "ALFRED // Playback complete"
                );

                this.emit("audioEnded", {
                    endTime:
                        this.audioContext.currentTime
                });

                break;
        }
    }

    handleCapacityUpdate(data) {
        this.metrics.bufferLevel =
            data.buffered || 0;

        this.metrics.samplesPlayed =
            data.samplesPlayed || 0;
    }

    /* AUDIO QUEUE */

    processPendingChunks() {
        if (
            !this.isWorkletReady ||
            !this.workletNode
        ) {
            return;
        }

        while (this.pendingChunks.length > 0) {
            const chunk =
                this.pendingChunks.shift();

            this.workletNode.port.postMessage(
                {
                    type: "audio",
                    streamId: this.streamId,
                    data: chunk
                },
                [chunk.buffer]
            );
        }

        if (this.pendingStreamEnd) {

            this.workletNode.port.postMessage({
                type: "stream-ended",
                streamId: this.streamId
            });

            this.pendingStreamEnd = false;
        }
    }

    /* RECEIVE AUDIO */

    playAudio(data) {
        if (!data || !data.length) return;

        let samples;

        if (data instanceof Int16Array) {
            samples = this.pcm16ToFloat32(data);

        } else {
            samples = new Float32Array(data);
        }

        const sampleCount = samples.length;

        const duration =
            sampleCount /
            this.audioContext.sampleRate;

        this.pendingChunks.push(samples);

        this.metrics.chunksPlayed++;

        this.playbackTime = Math.max(
            this.playbackTime,
            this.audioContext.currentTime
        ) + duration;

        this.processPendingChunks();

        this.emit("audioStarted", {
            startTime:
                this.audioContext.currentTime,

            duration,

            samples: sampleCount
        });
    }

    /* GENERATION COMPLETE */

    notifyStreamEnded() {
        this.pendingStreamEnd = true;

        console.log(
            "ALFRED // Generation complete"
        );

        this.processPendingChunks();

        this.resume().catch(error => {
            console.warn(
                "ALFRED // Audio resume failed:",
                error.message
            );
        });
    }

    /* PCM CONVERSION */

    pcm16ToFloat32(pcm16) {
        const float32 =
            new Float32Array(pcm16.length);

        for (let i = 0; i < pcm16.length; i++) {
            float32[i] = pcm16[i] / 32768;
        }

        return float32;
    }

    /* RESET PLAYBACK */

    reset() {
        this.streamId++;

        this.playbackTime = 0;

        this.pendingChunks = [];
        this.pendingStreamEnd = false;

        this.metrics = {
            chunksPlayed: 0,
            underruns: 0,
            bufferLevel: 0,
            samplesPlayed: 0
        };

        if (this.workletNode) {
            this.workletNode.port.postMessage({
                type: "reset",
                streamId: this.streamId
            });
        }
    }

    stopAllSources() {
        this.reset();
    }

    /* AUDIO CONTEXT */

    async resume() {
        if (
            this.audioContext.state === "suspended" ||
            this.audioContext.state === "interrupted"
        ) {
            await this.audioContext.resume();
        }
    }

    /* VOLUME */

    get volume() {
        return this.gainNode.gain.value;
    }

    set volume(value) {
        const volume = Math.max(
            0,
            Math.min(1, Number(value) || 0)
        );

        this.gainNode.gain.value = volume;

        this.emit("volumeChange", {
            volume
        });
    }

    /* AUDIO VISUALIZATION */

    getAnalyserData() {
        const bufferLength =
            this.analyser.frequencyBinCount;

        const data =
            new Uint8Array(bufferLength);

        this.analyser.getByteFrequencyData(data);

        return data;
    }

    getTimeDomainData() {
        const bufferLength =
            this.analyser.frequencyBinCount;

        const data =
            new Uint8Array(bufferLength);

        this.analyser.getByteTimeDomainData(data);

        return data;
    }

    /* DIAGNOSTICS */

    getPlaybackStatus() {
        const sampleRate =
            this.audioContext.sampleRate;

        const bufferMs =
            this.metrics.bufferLevel /
            sampleRate * 1000;

        return {
            currentTime:
                this.audioContext.currentTime,

            scheduledTime:
                this.playbackTime,

            bufferedDuration:
                bufferMs / 1000,

            state:
                this.audioContext.state,

            mode:
                this.completeBeforePlayback
                    ? "STABLE"
                    : "STREAMING",

            worklet: {
                bufferLevelSamples:
                    this.metrics.bufferLevel,

                bufferLevelMs:
                    bufferMs,

                underruns:
                    this.metrics.underruns,

                chunksPlayed:
                    this.metrics.chunksPlayed,

                samplesPlayed:
                    this.metrics.samplesPlayed,

                pendingChunks:
                    this.pendingChunks.length
            }
        };
    }
}
