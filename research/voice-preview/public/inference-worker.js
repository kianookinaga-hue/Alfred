
"use strict";

/* ==========================================
   ALFRED // NEURAL SPEECH ENGINE
   BUILD 48
   CLOUDFLARE MODEL GATEWAY
========================================== */

const BUILD = 58;
const VOICE_CONDITIONING_DB = "alfred-voice-conditioning-v1";
const MODEL_CACHE_VERSION = "alfred-models-english-v49";

const ORT_VERSION = "1.18.0";

// Only the isolated research preview requests the threaded runtime.
const PREVIEW_FAST = /(?:^|[?&])previewFast=1(?:&|$)/.test(self.location.search || "");
const PREVIEW_EXPRESSIVE = /(?:^|[?&])expressive=1(?:&|$)/.test(self.location.search || "");
const PREVIEW_STUDIO = /(?:^|[?&])studio=1(?:&|$)/.test(self.location.search || "");
const PREVIEW_WIDE_BATCH = /(?:^|[?&])wideBatch=1(?:&|$)/.test(self.location.search || "");
const PREVIEW_FAST_START = /(?:^|[?&])fastStart=1(?:&|$)/.test(self.location.search || "");
const PREVIEW_TWO_THREADS = /(?:^|[?&])threads=2(?:&|$)/.test(self.location.search || "");
const PREVIEW_FIDELITY = /(?:^|[?&])fidelity=1(?:&|$)/.test(self.location.search || "");
const PREVIEW_SAFE = /(?:^|[?&])previewSafe=1(?:&|$)/.test(self.location.search || "");
const ORT_CDN_BASE = PREVIEW_FAST || PREVIEW_SAFE
    ? self.location.origin + "/runtime/onnx/"
    : `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
function voiceThreadCount() {
    if (!self.crossOriginIsolated) return 1;
    if (PREVIEW_TWO_THREADS) return Math.min(2, navigator.hardwareConcurrency || 2);
    if (PREVIEW_SAFE) return 1;
    if (PREVIEW_FAST) return Math.max(1, Math.min(navigator.hardwareConcurrency || 2, lowMemoryMode() ? 2 : 4));
    return lowMemoryMode() ? 1 : Math.min(navigator.hardwareConcurrency || 4, 8);
}

const HF_CDN_BASE =
    self.location.origin + "/models";

const DEFAULT_LANGUAGE = "english_2026-04";

const LANGUAGE_BUNDLES = [
    "english_2026-04",
    "german",
    "italian",
    "portuguese",
    "spanish"
];

const MODEL_STEMS = {
    mimi_encoder: PREVIEW_FIDELITY ? "mimi_encoder.onnx" : "mimi_encoder_int8.onnx",
    text_conditioner: PREVIEW_FIDELITY ? "text_conditioner.onnx" : "text_conditioner_int8.onnx",
    flow_lm_main: PREVIEW_STUDIO && PREVIEW_FIDELITY ? "flow_lm_main.onnx" : "flow_lm_main_int8.onnx",
    flow_lm_flow: PREVIEW_FIDELITY ? "flow_lm_flow.onnx" : "flow_lm_flow_int8.onnx",
    mimi_decoder: PREVIEW_FIDELITY ? "mimi_decoder.onnx" : "mimi_decoder_int8.onnx"
};

const MAX_FRAMES = 500;
const CHUNK_GAP_SEC = 0.25;
const LOW_LATENCY_CUSTOM_GAP_SEC = 0.18;
const LSD_STEPS = PREVIEW_EXPRESSIVE && PREVIEW_FIDELITY ? 3 : PREVIEW_FIDELITY ? 2 : 1;
// Moderate latent sampling for the owner's original custom voice. Preserve
// other voices, number of flow steps, conditioning, model and playback rate.
const CUSTOM_VOICE_TEMPERATURE = PREVIEW_EXPRESSIVE && PREVIEW_FIDELITY ? 0.76 : PREVIEW_FIDELITY ? 0.65 : 0.50;
const OTHER_VOICE_TEMPERATURE = 0.70;

// A fixed seed is used only for the explicit A/B audition, not live dialogue.
function voiceRandom(seed) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return Math.random;
    let state=seed>>>0;
    return ()=>{state=(state+0x6D2B79F5)>>>0;let t=Math.imul(state^(state>>>15),1|state);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296;};
}
function sampleVoiceLatent(latent, voiceName, random = Math.random) {
    const std = Math.sqrt(voiceName === "custom" ? CUSTOM_VOICE_TEMPERATURE : OTHER_VOICE_TEMPERATURE);
    for (let i = 0; i < latent.length; i++) {
        let u = 0, v = 0;
        while (u === 0) u = random();
        while (v === 0) v = random();
        latent[i] = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * std;
    }
    return latent;
}

let runtime = null;
let runtimeReady = false;
let sentencepieceLoaded = false;

let currentLanguage = DEFAULT_LANGUAGE;
let bundleMetadata = null;
let tokenizerProcessor = null;
let bosBeforeVoice = null;

let mimiEncoderSession = null;
let textConditionerSession = null;
let flowLmMainSession = null;
let flowLmFlowSession = null;
let mimiDecoderSession = null;

let currentSampleRate = 24000;
let currentSamplesPerFrame = 1920;
let currentLatentDim = 32;
let currentConditioningDim = 1024;
let currentMaxTokenPerChunk = 50;

let predefinedVoiceRecords = {};
let customVoiceEmbedding = null;
let currentVoiceName = null;

let voiceConditioningCache = new Map();

let stTensors = [];

let isGenerating = false;
let isReady = false;
let isLoading = false;
let generationActive = false;

/* COMMUNICATION */

function emit(type, payload = {}, transfers = []) {
    self.postMessage(
        { type, ...payload },
        transfers
    );
}

function status(text, state = "loading") {
    emit("status", {
        status: text,
        state
    });
}

function delay(ms) {
    return new Promise(resolve =>
        setTimeout(resolve, ms)
    );
}

/* DEVICE DETECTION */

function checkIsIOS() {
    return /iPad|iPhone|iPod/.test(
        navigator.userAgent
    ) || (
        navigator.platform === "MacIntel" &&
        navigator.maxTouchPoints > 1
    );
}

function checkIsSafari() {
    return /^((?!chrome|android).)*safari/i.test(
        navigator.userAgent
    );
}

function lowMemoryMode() {
    return checkIsIOS() || checkIsSafari();
}

/* MODEL GATEWAY */

function bundlePath(language, filename) {
    const fullPrecision = PREVIEW_FIDELITY && language === DEFAULT_LANGUAGE &&
        /^(?:mimi_encoder|text_conditioner|flow_lm_flow|mimi_decoder|flow_lm_main)\.onnx$/.test(filename);
    return `${fullPrecision ? self.location.origin + "/models-fidelity" : HF_CDN_BASE}/onnx/${language}/${filename}`;
}

async function fetchResource(url, label) {
    let lastError = null;
    let modelCache = null;
    try {
        if (typeof caches !== "undefined") {
            modelCache = await caches.open(MODEL_CACHE_VERSION);
            const cached = await modelCache.match(url);
            if (cached) return cached;
        }
    } catch (_) {}

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            console.log(
                `ALFRED // Downloading ${label}`,
                url
            );

            const response = await fetch(url, {
                method: "GET",
                credentials: "same-origin",
                cache: "default"
            });

            if (!response.ok) {
                const error = new Error(
                    `${label}: HTTP ${response.status}`
                );

                error.permanent =
                    response.status >= 400 &&
                    response.status < 500 &&
                    response.status !== 429;

                throw error;
            }

            const contentType =
                response.headers.get("content-type") || "";

            if (contentType.includes("text/html")) {
                const error = new Error(
                    `${label}: Server returned HTML instead of model data`
                );

                error.permanent = true;

                throw error;
            }

            if (modelCache) {
                try { await modelCache.put(url, response.clone()); } catch (_) {}
            }
            return response;

        } catch (error) {
            lastError = error;

            console.warn(
                `ALFRED // ${label} attempt ${attempt}:`,
                error.message
            );

            if (error.permanent) break;

            if (attempt < 3) {
                status(
                    `Retrying ${label} (${attempt + 1}/3)...`
                );

                await delay(attempt * 1000);
            }
        }
    }

    throw new Error(
        `${label} failed: ${lastError?.message || "Unknown error"}`
    );
}

/* ONNX INITIALIZATION */

async function loadOrt() {
    if (runtimeReady && runtime) return;

    status("Initializing ONNX Runtime...");

    if (!self.ort) {
        const filename = lowMemoryMode()
            ? "ort.min.js"
            : "ort.all.min.js";

        const url = ORT_CDN_BASE + filename;

        try {
            importScripts(url);

        } catch (error) {
            const response = await fetch(url);

            if (!response.ok) {
                throw new Error(
                    "ONNX download failed: " +
                    response.status
                );
            }

            const source = await response.text();

            const blob = new Blob(
                [source],
                { type: "application/javascript" }
            );

            const blobURL = URL.createObjectURL(blob);

            try {
                importScripts(blobURL);
            } finally {
                URL.revokeObjectURL(blobURL);
            }
        }
    }

    runtime = self.ort;

    if (
        !runtime ||
        !runtime.Tensor ||
        !runtime.InferenceSession
    ) {
        throw new Error(
            "ONNX Runtime library unavailable."
        );
    }

    runtime.env.wasm.wasmPaths = ORT_CDN_BASE;
    runtime.env.logLevel = "error";

    if (lowMemoryMode()) {
        runtime.env.wasm.numThreads = voiceThreadCount();
        runtime.env.wasm.simd = WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]));
        runtime.env.wasm.proxy = false;

    } else {
        runtime.env.wasm.simd = true;

        runtime.env.wasm.numThreads = voiceThreadCount();
    }

    precomputeFlowBuffers();

    runtimeReady = true;

    status("ONNX Runtime initialized (" + runtime.env.wasm.numThreads + " thread" + (runtime.env.wasm.numThreads === 1 ? "" : "s") + ")", "idle");

    console.log(
        "ALFRED // ONNX Runtime initialized"
    );

    console.log(
        "ALFRED // MODEL GATEWAY:",
        HF_CDN_BASE
    );
}

function createTensor(dtype, data, dims) {
    if (!runtime) {
        throw new Error(
            "ONNX Runtime not initialized."
        );
    }

    return new runtime.Tensor(
        dtype,
        data,
        dims
    );
}

function precomputeFlowBuffers() {
    stTensors = [];

    const dt = 1 / LSD_STEPS;

    for (let step = 0; step < LSD_STEPS; step++) {
        const s = step / LSD_STEPS;
        const t = s + dt;

        stTensors.push({
            s: createTensor(
                "float32",
                new Float32Array([s]),
                [1, 1]
            ),

            t: createTensor(
                "float32",
                new Float32Array([t]),
                [1, 1]
            )
        });
    }
}

/* TOKENIZER */

function ensureSentencepieceLoaded() {
    if (sentencepieceLoaded) return;

    if (!self.SentencePieceProcessor) {
        importScripts(
            "./sentencepiece.js?v=2.0.5"
        );
    }

    if (!self.SentencePieceProcessor) {
        throw new Error(
            "SentencePiece tokenizer unavailable."
        );
    }

    sentencepieceLoaded = true;
}

/* TENSOR STATE */

function makeFilledArray(shape, dtype, fill) {
    const size = shape.reduce(
        (a, b) => a * b,
        1
    );

    if (dtype === "int64") {
        return new BigInt64Array(size);
    }

    if (dtype === "bool") {
        return new Uint8Array(size);
    }

    const data = new Float32Array(size);

    if (fill === "nan") data.fill(NaN);
    if (fill === "ones") data.fill(1);

    return data;
}

function initStateFromManifest(manifest) {
    const state = {};

    for (const entry of manifest) {
        state[entry.input_name] = createTensor(
            entry.dtype,
            makeFilledArray(
                entry.shape,
                entry.dtype,
                entry.fill
            ),
            entry.shape
        );
    }

    return state;
}

function cloneState(state) {
    return { ...state };
}

function updateStateFromManifestOutputs(
    state,
    result,
    manifest
) {
    for (const entry of manifest) {
        state[entry.input_name] =
            result[entry.output_name];
    }
}

function groupVoiceRecordByModule(record) {
    const grouped = {};

    for (const [key, value] of Object.entries(record)) {
        const slash = key.indexOf("/");

        if (slash === -1) continue;

        const moduleName = key.slice(0, slash);
        const tensorKey = key.slice(slash + 1);

        if (!grouped[moduleName]) {
            grouped[moduleName] = {};
        }

        grouped[moduleName][tensorKey] = value;
    }

    return grouped;
}

function adaptTypedArray(source, entry) {
    const targetShape = entry.shape;

    const targetSize = targetShape.reduce(
        (a, b) => a * b,
        1
    );

    const target = makeFilledArray(
        targetShape,
        entry.dtype,
        entry.fill
    );

    if (source.data.length === targetSize) {
        if (entry.dtype === "int64") {
            return BigInt64Array.from(
                source.data,
                value => BigInt(value)
            );
        }

        if (entry.dtype === "bool") {
            return new Uint8Array(source.data);
        }

        return new Float32Array(source.data);
    }

    if (
        source.shape.length !== targetShape.length ||
        source.shape.length === 0
    ) {
        return target;
    }

    const strides = [];
    let stride = 1;

    for (let i = source.shape.length - 1; i >= 0; i--) {
        strides[i] = stride;
        stride *= source.shape[i];
    }

    const indices = new Array(
        source.shape.length
    ).fill(0);

    const limits = source.shape.map(
        (dim, i) => Math.min(dim, targetShape[i])
    );

    if (limits.some(dim => dim === 0)) {
        return target;
    }

    function targetIndex(coords) {
        let index = 0;
        let targetStride = 1;

        for (let i = targetShape.length - 1; i >= 0; i--) {
            index += coords[i] * targetStride;
            targetStride *= targetShape[i];
        }

        return index;
    }

    let done = false;

    while (!done) {
        let sourceIndex = 0;

        for (let i = 0; i < indices.length; i++) {
            sourceIndex += indices[i] * strides[i];
        }

        const value = source.data[sourceIndex];

        target[targetIndex(indices)] =
            entry.dtype === "int64"
                ? BigInt(value)
                : Number(value);

        for (let dim = indices.length - 1; dim >= 0; dim--) {
            indices[dim]++;

            if (indices[dim] < limits[dim]) break;

            indices[dim] = 0;

            if (dim === 0) done = true;
        }
    }

    return target;
}

function deriveStep(moduleState) {
    let value = 0n;

    if (moduleState.step) {
        value = BigInt(moduleState.step.data[0]);

    } else if (
        moduleState.offset &&
        !moduleState.end_offset
    ) {
        value = BigInt(moduleState.offset.data[0]);

    } else if (moduleState.current_end) {
        value = BigInt(
            moduleState.current_end.shape[0]
        );
    }

    return {
        data: BigInt64Array.from([value]),
        shape: [1],
        dtype: "int64"
    };
}

function stateFromVoiceRecord(record) {
    const grouped = groupVoiceRecordByModule(record);

    const state = initStateFromManifest(
        bundleMetadata.flow_lm_state_manifest
    );

    for (const entry of bundleMetadata.flow_lm_state_manifest) {
        const moduleState = grouped[entry.module] || {};

        let source = moduleState[entry.key];

        if (!source && entry.key === "step") {
            source = deriveStep(moduleState);
        }

        if (!source) continue;

        state[entry.input_name] = createTensor(
            entry.dtype,
            adaptTypedArray(source, entry),
            entry.shape
        );
    }

    return state;
}

/* VOICE CONDITIONING */

function prepareVoiceEmbeddingData(voiceEmb) {
    let data = voiceEmb.data;
    let dims = voiceEmb.shape.slice();

    if (
        bundleMetadata.insert_bos_before_voice &&
        bosBeforeVoice
    ) {
        const bosData = bosBeforeVoice.data;

        const combined = new Float32Array(
            bosData.length + data.length
        );

        combined.set(bosData, 0);
        combined.set(data, bosData.length);

        data = combined;

        dims = [
            1,
            dims[1] + bosBeforeVoice.shape[1],
            dims[2]
        ];
    }

    return createTensor(
        "float32",
        data,
        dims
    );
}

async function buildVoiceConditionedState(voiceEmb) {
    const state = initStateFromManifest(
        bundleMetadata.flow_lm_state_manifest
    );

    const result = await flowLmMainSession.run({
        sequence: createTensor(
            "float32",
            new Float32Array(0),
            [1, 0, currentLatentDim]
        ),

        text_embeddings:
            prepareVoiceEmbeddingData(voiceEmb),

        ...state
    });

    updateStateFromManifestOutputs(
        state,
        result,
        bundleMetadata.flow_lm_state_manifest
    );

    return state;
}

async function ensurePredefinedVoiceCached(
    voiceName,
    options = {}
) {
    const {
        force = false,
        statusText = "Preparing voice..."
    } = options;

    if (!predefinedVoiceRecords[voiceName]) {
        throw new Error(
            "Unknown built-in voice: " + voiceName
        );
    }

    if (!force && voiceConditioningCache.has(voiceName)) {
        return voiceConditioningCache.get(voiceName);
    }

    status(statusText);

    const conditioned = stateFromVoiceRecord(
        predefinedVoiceRecords[voiceName]
    );

    voiceConditioningCache.set(
        voiceName,
        conditioned
    );

    return conditioned;
}

async function ensureCustomVoiceCached(options = {}) {
    const {
        force = false,
        statusText = "Preparing custom voice..."
    } = options;

    if (!customVoiceEmbedding) {
        throw new Error(
            "No custom voice loaded."
        );
    }

    if (!force && voiceConditioningCache.has("custom")) {
        return voiceConditioningCache.get("custom");
    }

    status(statusText);

    const conditioned =
        await buildVoiceConditionedState(
            customVoiceEmbedding
        );

    voiceConditioningCache.set(
        "custom",
        conditioned
    );

    return conditioned;
}

/* MODEL DATA PARSERS */

function parseNpyFloat32(buffer) {
    const view = new DataView(buffer);

    const magic = new Uint8Array(buffer, 0, 6);

    const expected = [
        0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59
    ];

    for (let i = 0; i < expected.length; i++) {
        if (magic[i] !== expected[i]) {
            throw new Error("Invalid NPY file.");
        }
    }

    const major = view.getUint8(6);

    const headerLength = major === 1
        ? view.getUint16(8, true)
        : view.getUint32(8, true);

    const headerOffset = major === 1 ? 10 : 12;

    const header = new TextDecoder().decode(
        new Uint8Array(
            buffer,
            headerOffset,
            headerLength
        )
    );

    const match = header.match(
        /\(\s*([0-9,\s]+)\)/
    );

    if (!match) {
        throw new Error("Invalid NPY shape.");
    }

    const shape = match[1]
        .split(",")
        .map(value => value.trim())
        .filter(Boolean)
        .map(Number);

    const dataOffset = headerOffset + headerLength;

    return {
        data: new Float32Array(
            buffer.slice(dataOffset)
        ),
        shape
    };
}

function parseVoiceStatesBin(buffer) {
    const view = new DataView(buffer);
    const decoder = new TextDecoder();

    let offset = 0;

    const magic = decoder.decode(
        new Uint8Array(buffer, offset, 5)
    );

    offset += 5;

    if (magic !== "PTVB1") {
        throw new Error("Invalid voice data.");
    }

    const voices = {};

    const voiceCount = view.getUint32(offset, true);
    offset += 4;

    for (let i = 0; i < voiceCount; i++) {
        const nameLength = view.getUint16(offset, true);
        offset += 2;

        const name = decoder.decode(
            new Uint8Array(
                buffer,
                offset,
                nameLength
            )
        );

        offset += nameLength;

        const tensorCount = view.getUint16(offset, true);
        offset += 2;

        const tensors = {};

        for (let j = 0; j < tensorCount; j++) {
            const keyLength = view.getUint16(offset, true);
            offset += 2;

            const key = decoder.decode(
                new Uint8Array(
                    buffer,
                    offset,
                    keyLength
                )
            );

            offset += keyLength;

            const dtypeCode = view.getUint8(offset++);
            const rank = view.getUint8(offset++);

            const shape = [];

            for (let k = 0; k < rank; k++) {
                shape.push(
                    view.getUint32(offset, true)
                );

                offset += 4;
            }

            const byteLength = view.getUint32(offset, true);
            offset += 4;

            const bytes = buffer.slice(
                offset,
                offset + byteLength
            );

            offset += byteLength;

            let data;
            let dtype;

            if (dtypeCode === 0) {
                data = new Float32Array(bytes);
                dtype = "float32";

            } else if (dtypeCode === 1) {
                data = new BigInt64Array(bytes);
                dtype = "int64";

            } else if (dtypeCode === 2) {
                data = new Uint8Array(bytes);
                dtype = "bool";

            } else {
                throw new Error(
                    "Unsupported voice tensor type."
                );
            }

            tensors[key] = {
                data,
                shape,
                dtype
            };
        }

        voices[name] = tensors;
    }

    return voices;
}

/* MODEL SESSION MANAGEMENT */

function getSessionOptions() {
    const options = {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all"
    };

    if (lowMemoryMode()) {
        options.enableCpuMemArena = false;
        options.enableMemPattern = false;
        // Keep the low-memory arena settings, but permit inexpensive graph
        // rewrites on mobile. A session that rejects this profile retries
        // exactly the original disabled-optimization settings.
        options.graphOptimizationLevel = "basic";
    }

    return options;
}

async function createVoiceSession(bytes) {
    const options = getSessionOptions();
    try {
        return await runtime.InferenceSession.create(bytes, options);
    } catch (error) {
        if (!lowMemoryMode() || options.graphOptimizationLevel !== "basic") throw error;
        status("Retrying compatible mobile inference settings...");
        return await runtime.InferenceSession.create(bytes, {
            ...options,
            graphOptimizationLevel: "disabled"
        });
    }
}

async function releaseSession(session) {
    if (
        session &&
        typeof session.release === "function"
    ) {
        await session.release();
    }
}

async function releaseModels() {
    const sessions = [
        mimiEncoderSession,
        textConditionerSession,
        flowLmMainSession,
        flowLmFlowSession,
        mimiDecoderSession
    ];

    for (const session of sessions) {
        try {
            await releaseSession(session);
        } catch (error) {
            console.warn(
                "Session cleanup:",
                error.message
            );
        }
    }

    mimiEncoderSession = null;
    textConditionerSession = null;
    flowLmMainSession = null;
    flowLmFlowSession = null;
    mimiDecoderSession = null;

    voiceConditioningCache.clear();
}

// Start one independent resource request early. Store rejection as a value so
// an early network failure cannot become an unhandled promise while ONNX is
// still initializing. No model/session or voice identity changes.
function beginStartupResource(url, label) {
    try {
        return Promise.resolve(fetchResource(url, label)).then(
            response => ({response}), error => ({error})
        );
    } catch (error) {
        return Promise.resolve({error});
    }
}
async function takeStartupResource(task) {
    const entry = await task;
    if (entry.error) throw entry.error;
    return entry.response;
}

async function loadModel(language, name, number, startupResource = null) {
    status(`Loading model ${number}/4...`);

    const url = bundlePath(
        language,
        MODEL_STEMS[name]
    );

    console.log(
        `ALFRED // Model ${number}/4:`,
        url
    );

    try {
        return await createVoiceSession(
            new Uint8Array(await (await (startupResource ? takeStartupResource(startupResource) : fetchResource(url, name))).arrayBuffer())
        );

    } catch (error) {
        throw new Error(
            `Model ${number}/4 (${name}): ${error.message}`
        );
    }
}

async function ensureEncoderSessionLoaded() {
    if (mimiEncoderSession) return;

    status("Loading voice encoder...");

    const url = bundlePath(
        currentLanguage,
        MODEL_STEMS.mimi_encoder
    );

    console.log(
        "ALFRED // Voice encoder:",
        url
    );

    mimiEncoderSession =
        await createVoiceSession(
            new Uint8Array(await (await fetchResource(url, 'Voice encoder')).arrayBuffer())
        );

    status("Voice encoder ready", "idle");
}

async function encodeVoiceAudio(audioData) {
    await ensureEncoderSessionLoaded();

    const audio = audioData instanceof Float32Array
        ? audioData
        : new Float32Array(audioData);

    if (!audio.length) {
        throw new Error(
            "Empty audio recording."
        );
    }

    try {
        const input = createTensor(
            "float32",
            audio,
            [1, 1, audio.length]
        );

        const outputs = await mimiEncoderSession.run({
            audio: input
        });

        const embeddings =
            outputs[mimiEncoderSession.outputNames[0]];

        let dims = embeddings.dims.slice();

        const data = new Float32Array(
            embeddings.data
        );

        while (dims.length > 3 && dims[0] === 1) {
            dims = dims.slice(1);
        }

        if (dims.length === 2) {
            dims = [1, dims[0], dims[1]];
        }

        return {
            data,
            shape: dims
        };

    } finally {
        if (lowMemoryMode()) {
            await releaseSession(mimiEncoderSession);
            mimiEncoderSession = null;
        }
    }
}

/* LOCAL VOICE CONDITIONING CACHE
   A single bounded derived embedding, never raw audio. Cache misses, corrupt
   records, unsupported storage and model/reference changes always re-encode. */
async function digestBytes(bytes) {
    const hash = await self.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2,"0")).join("");
}
async function voiceCacheKey(audio) {
    if (!(audio instanceof Float32Array) || audio.length < 24000 || audio.length > 240000) return null;
    const model = await digestBytes(new TextEncoder().encode(JSON.stringify({
        cache: MODEL_CACHE_VERSION, runtime: ORT_VERSION, language: currentLanguage,
        stems: MODEL_STEMS, metadata: bundleMetadata
    })));
    return model + ":" + await digestBytes(audio);
}
function validVoiceEmbedding(embedding) {
    const shape=embedding?.shape, data=embedding?.data;
    return Array.isArray(shape)&&shape.length===3&&shape[0]===1&&
        Number.isSafeInteger(shape[1])&&shape[1]>0&&shape[1]<=1024&&
        shape[2]===currentConditioningDim&&data instanceof Float32Array&&
        data.length===shape[1]*shape[2]&&data.byteLength<=8*1024*1024&&
        data.every(Number.isFinite);
}
// Optional storage never holds up startup indefinitely, including Safari's
// suspended/blocked IndexedDB transactions. Only one current record is stored.
function voiceCacheIO(mode, record) {
    if (!self.indexedDB) return Promise.resolve(null);
    return new Promise(resolve=>{
        let db=null, tx=null, finished=false, result=null;
        const finish=value=>{
            if(finished)return;finished=true;clearTimeout(timer);
            try{db?.close();}catch{}resolve(value);
        };
        const timer=setTimeout(()=>{
            try{tx?.abort();}catch{}finish(null);
        },1200);
        try {
            const req=self.indexedDB.open(VOICE_CONDITIONING_DB,1);
            req.onupgradeneeded=()=>req.result.createObjectStore("current");
            req.onerror=req.onblocked=()=>finish(null);
            req.onsuccess=()=>{
                db=req.result;
                if(finished){db.close();return;}
                try {
                    tx=db.transaction("current",mode==="read"?"readonly":"readwrite");
                    const store=tx.objectStore("current");
                    const action=mode==="read"?store.get("embedding"):
                        mode==="clear"?store.delete("embedding"):store.put(record,"embedding");
                    action.onsuccess=()=>{result=mode==="read"?action.result:true;};
                    action.onerror=()=>finish(null);
                    tx.oncomplete=()=>finish(result);
                    tx.onerror=tx.onabort=()=>finish(null);
                } catch (_) { finish(null); }
            };
        } catch (_) {finish(null);}
    });
}
// Candidate 04 caches the actual model-conditioned KV tensors as well as the
// reference embedding. Reuse only for the identical model and reference.
// Never persist microphone audio or conversation state.
const CONDITIONED_STATE_LIMIT = 32 * 1024 * 1024;
async function packConditionedState(state) {
    const packed = [];let bytes = 0;
    for(const entry of bundleMetadata.flow_lm_state_manifest){
        const tensor=state[entry.input_name],data=tensor?.data,dims=tensor?.dims;
        if(!data || !Array.isArray(dims) || tensor.type!==entry.dtype)return null;
        bytes+=data.byteLength;
        if(bytes>CONDITIONED_STATE_LIMIT)return null;
        packed.push({name:entry.input_name,dtype:entry.dtype,dims:[...dims],data,checksum:await digestBytes(data)});
    }
    return packed;
}
async function unpackConditionedState(packed) {
    const manifest=bundleMetadata.flow_lm_state_manifest;
    if(!Array.isArray(packed)||packed.length!==manifest.length)return null;
    let bytes=0;const state={};
    for(let i=0;i<manifest.length;i++){
        const m=manifest[i],p=packed[i];
        if(!p||p.name!==m.input_name||p.dtype!==m.dtype||!Array.isArray(p.dims)||p.dims.length!==m.shape.length||
           !p.dims.every(n=>Number.isSafeInteger(n)&&n>=0)||p.dims.reduce((a,b)=>a*b,1)!==p.data?.length)return null;
        const type=m.dtype==="float32"?Float32Array:m.dtype==="int64"?BigInt64Array:m.dtype==="bool"?Uint8Array:null;
        if(!type||!(p.data instanceof type))return null;
        bytes+=p.data.byteLength;if(bytes>CONDITIONED_STATE_LIMIT||p.checksum!==await digestBytes(p.data))return null;
        state[m.input_name]=createTensor(m.dtype,p.data,p.dims);
    }
    return state;
}
async function saveConditioning(key,embedding,io){
    if(!key||!validVoiceEmbedding(embedding))return;
    try{
        const record={key,embedding,checksum:await digestBytes(embedding.data)};
        if(PREVIEW_FAST_START)record.conditioned=await packConditionedState(voiceConditioningCache.get("custom"));
        // Do not block voice readiness on the optional local database write.
        Promise.resolve(io("write",record)).catch(()=>{});
    }catch(_){}
}
async function restoreVoiceConditioning(audio, useCache, io=voiceCacheIO) {
    let key=null, cached=null, savedState=null;
    if(useCache){
        try {
            key=await voiceCacheKey(audio);
            if(key){
                const record=await io("read");
                if(record?.key===key&&validVoiceEmbedding(record.embedding)&&
                    record.checksum===await digestBytes(record.embedding.data)){cached=record.embedding;savedState=record.conditioned;}
            }
        }catch (_) {key=null;}
    }
    if(cached){
        try {
            status("Restoring saved voice conditioning...");
            customVoiceEmbedding=cached;
            if(PREVIEW_FAST_START&&savedState){
                const state=await unpackConditionedState(savedState);
                if(state){voiceConditioningCache.set("custom",state);status("Restored prepared voice state","idle");return true;}
            }
            await ensureCustomVoiceCached({force:true});
            if(PREVIEW_FAST_START)await saveConditioning(key,cached,io);
            return true;
        } catch (_) {
            voiceConditioningCache.delete("custom");customVoiceEmbedding=null;
            try{await io("clear");}catch{}
        }
    }
    customVoiceEmbedding=await encodeVoiceAudio(audio);
    await ensureCustomVoiceCached({force:true});
    await saveConditioning(key,customVoiceEmbedding,io);
    return false;
}

/* LANGUAGE BUNDLE */

async function loadBundle(
    language,
    { initialLoad = false, customOnly = false } = {}
) {
    if (!LANGUAGE_BUNDLES.includes(language)) {
        throw new Error("Unsupported language.");
    }

    if (isLoading) {
        throw new Error(
            "Models are already loading."
        );
    }

    isLoading = true;
    isReady = false;

    try {
        // Independent startup dependencies: start metadata retrieval while the
        // runtime initializes, keeping model session allocation sequential on iOS.
        const metadataTask=fetchResource(bundlePath(language,"bundle.json"),"Bundle metadata");
        // Only one heavy model download may overlap metadata/runtime startup,
        // and only for the initial custom voice load. Never allocate two ONNX
        // sessions concurrently or prefetch other heavy model files on iOS.
        const firstModelTask = initialLoad && customOnly
            ? beginStartupResource(bundlePath(language, MODEL_STEMS.text_conditioner), "text_conditioner")
            : null;
        const [metadataResponse]=await Promise.all([metadataTask,loadOrt()]);
        status(`Loading ${language} bundle...`);

        bundleMetadata =
            await metadataResponse.json();

        if (
            !bundleMetadata.flow_lm_state_manifest ||
            !bundleMetadata.mimi_state_manifest ||
            !bundleMetadata.tokenizer_file
        ) {
            throw new Error(
                "Invalid or incomplete bundle metadata."
            );
        }

        console.log(
            "ALFRED // Bundle metadata received"
        );

        currentLanguage = language;

        currentSampleRate = Number(
            bundleMetadata.sample_rate || 24000
        );

        currentSamplesPerFrame = Number(
            bundleMetadata.samples_per_frame || 1920
        );

        currentLatentDim = Number(
            bundleMetadata.latent_dim || 32
        );

        currentConditioningDim = Number(
            bundleMetadata.conditioning_dim || 1024
        );

        currentMaxTokenPerChunk = Number(
            bundleMetadata.max_token_per_chunk || 50
        );

        // Tokenizer and optional BOS data are independent of the four heavy
        // session allocations. Start both once validated bundle metadata
        // is available, and consume at their original use sites.
        const tokenizerTask=beginStartupResource(bundlePath(language,bundleMetadata.tokenizer_file), "Tokenizer");
        const bosTask=bundleMetadata.bos_before_voice_file
            ? beginStartupResource(bundlePath(language,bundleMetadata.bos_before_voice_file), "Voice conditioning data")
            : null;

        await releaseModels();

        customVoiceEmbedding = null;

        const nextResource = name => PREVIEW_FAST_START && !PREVIEW_STUDIO && !lowMemoryMode() ? beginStartupResource(bundlePath(language,MODEL_STEMS[name]),name) : null;
        const mainTask=nextResource("flow_lm_main");
        textConditionerSession = await loadModel(language,"text_conditioner",1,firstModelTask);
        const flowTask=nextResource("flow_lm_flow");


        flowLmMainSession = await loadModel(
            language,
            "flow_lm_main",
            2,mainTask
        );
        const decoderTask=nextResource("mimi_decoder");


        flowLmFlowSession = await loadModel(
            language,
            "flow_lm_flow",
            3,flowTask
        );


        mimiDecoderSession = await loadModel(
            language,
            "mimi_decoder",
            4,decoderTask
        );

        status("Loading tokenizer...");

        const tokenizerResponse = await takeStartupResource(tokenizerTask);

        const tokenizerBuffer =
            await tokenizerResponse.arrayBuffer();

        ensureSentencepieceLoaded();

        tokenizerProcessor =
            new self.SentencePieceProcessor();

        await tokenizerProcessor.loadFromArrayBuffer(
            tokenizerBuffer
        );

        bosBeforeVoice = null;

        if (bosTask) {
            const response = await takeStartupResource(bosTask);

            bosBeforeVoice = parseNpyFloat32(
                await response.arrayBuffer()
            );
        }

        let availableVoices = [], defaultVoice = "custom";
        if (customOnly) {
            predefinedVoiceRecords = {};
            voiceConditioningCache = new Map();
            currentVoiceName = "custom";
        } else {
        status("Loading voice profiles...");

        const voicesResponse = await fetchResource(
            bundlePath(language, "voices.bin"),
            "Voice profiles"
        );

        predefinedVoiceRecords =
            parseVoiceStatesBin(
                await voicesResponse.arrayBuffer()
            );

        voiceConditioningCache = new Map();

        availableVoices = Object.keys(
            predefinedVoiceRecords
        );

        if (!availableVoices.length) {
            throw new Error(
                "No built-in voices were found."
            );
        }

        defaultVoice =
            availableVoices.includes("alba")
                ? "alba"
                : availableVoices[0];

        currentVoiceName = defaultVoice;

        await ensurePredefinedVoiceCached(
            defaultVoice,
            {
                force: true,
                statusText:
                    `Preparing voice (${defaultVoice})...`
            }
        );

        }

        isReady = true;

        emit("voices_loaded", {
            voices: availableVoices,
            defaultVoice,
            language
        });

        emit("bundle_loaded", {
            language,
            sampleRate: currentSampleRate,
            initialLoad
        });

        emit("model_status", {
            status: "ready",
            text: `Ready (${language})`
        });

        emit("loaded");

        status("Ready", "idle");

        console.log(
            "ALFRED // SPEECH ENGINE ONLINE"
        );

    } catch (error) {
        isReady = false;

        await releaseModels();

        throw error;

    } finally {
        isLoading = false;
    }
}

/* TEXT PREPARATION */

function prepareTextPrompt(text) {
    let prompt = String(text || "").trim();

    if (!prompt) {
        return {
            text: "",
            framesAfterEos: 1
        };
    }

    prompt = prompt
        .replace(/\r/g, " ")
        .replace(/\n/g, " ")
        .replace(/\s+/g, " ");

    if (bundleMetadata.remove_semicolons) {
        prompt = prompt.replace(/;/g, ",");
    }

    const wordCount = prompt
        .split(/\s+/)
        .filter(Boolean)
        .length;

    let framesAfterEos =
        wordCount <= 4 ? 3 : 1;

    if (
        bundleMetadata.model_recommended_frames_after_eos
        != null
    ) {
        framesAfterEos = Number(
            bundleMetadata.model_recommended_frames_after_eos
        );
    }

    if (!/[A-ZÀ-Þ]/.test(prompt[0])) {
        prompt =
            prompt[0].toUpperCase() +
            prompt.slice(1);
    }

    if (/[0-9A-Za-zÀ-ÿ]$/.test(prompt)) {
        prompt += ".";
    }

    if (
        bundleMetadata.pad_with_spaces_for_short_inputs &&
        wordCount < 5
    ) {
        prompt = "        " + prompt;
    }

    return {
        text: prompt,
        framesAfterEos
    };
}

function splitIntoBestSentences(text, { interactive = false } = {}) {
    const prepared = prepareTextPrompt(text);

    if (!prepared.text) {
        return {
            chunks: [],
            framesAfterEos: prepared.framesAfterEos
        };
    }

    const sentences =
        prepared.text.match(
            /[^.!?]+[.!?]+|[^.!?]+$/g
        ) || [prepared.text];

    const chunks = [];

    let currentChunk = "";

    for (const sentence of sentences) {
        const value = sentence.trim();

        if (!value) continue;

        const ids = tokenizerProcessor.encodeIds(value);

        // An interactive response can begin with a complete, short sentence.
        // In slower-than-real-time mode this avoids holding a whole paragraph
        // before the first continuous audio. Never insert or discard words,
        // and don't split on a one-word abbreviation or a long first sentence.
        if (interactive && sentences.length > 1 && chunks.length === 0 &&
            !currentChunk && value.split(/\s+/).length >= 3 &&
            ids.length <= Math.min(18, currentMaxTokenPerChunk)) {
            chunks.push(value);
            continue;
        }

        if (ids.length > currentMaxTokenPerChunk) {
            if (currentChunk) {
                chunks.push(currentChunk);
                currentChunk = "";
            }

            for (
                let i = 0;
                i < ids.length;
                i += currentMaxTokenPerChunk
            ) {
                const part = tokenizerProcessor.decodeIds(
                    ids.slice(
                        i,
                        i + currentMaxTokenPerChunk
                    )
                ).trim();

                if (part) chunks.push(part);
            }

            continue;
        }

        const combined = currentChunk
            ? `${currentChunk} ${value}`
            : value;

        if (
            tokenizerProcessor.encodeIds(combined).length >
            currentMaxTokenPerChunk
        ) {
            if (currentChunk) {
                chunks.push(currentChunk);
            }

            currentChunk = value;

        } else {
            currentChunk = combined;
        }
    }

    if (currentChunk) {
        chunks.push(currentChunk);
    }

    return {
        chunks,
        framesAfterEos: prepared.framesAfterEos
    };
}

/* SPEECH GENERATION */

async function startGeneration(text, voiceName, lowLatency = false, auditionSeed) {
    if (generationActive) return;

    generationActive = true;
    isGenerating = true;

    status("Generating...", "running");

    emit("generation_started", {
        data: {
            time: performance.now()
        }
    });

    let failed = false;

    try {
        const {
            chunks,
            framesAfterEos
        } = splitIntoBestSentences(text, { interactive: lowLatency && voiceName === "custom" && !PREVIEW_FIDELITY });

        if (!chunks.length) {
            throw new Error("No text supplied.");
        }

        if (voiceName === "custom") {
            await ensureCustomVoiceCached();

        } else {
            await ensurePredefinedVoiceCached(voiceName);
        }

        currentVoiceName = voiceName;

        if (isGenerating) {
            await runGenerationPipeline(
                voiceName,
                chunks,
                framesAfterEos,
                lowLatency,voiceRandom(auditionSeed)
            );
        }

    } catch (error) {
        failed = true;

        emit("error", {
            error: error.toString()
        });

    } finally {
        // A stop finishes only when the ONNX pipeline has actually unwound.
        // Clients must not start another reply while the previous one is active.
        const completed = isGenerating;
        isGenerating = false;
        generationActive = false;
        if (completed) {
            emit("stream_ended");
            if (!failed) status("Finished", "idle");
        } else {
            emit("generation_stopped");
        }
    }
}

// The original low-latency path decoded three 80 ms frames at a time.
// That repeatedly runs the stateful decoder before the playback buffer is
// large enough to start. A six-frame batch supplies a 480 ms startup
// reserve in one decoder invocation and amortizes decoder launch overhead.
// Keep the same autoregressive frames, decoder state, voice and sample rate.
// The noninteractive studio path retains its previous batching.
function playbackDecodeThreshold(firstAudio, lowLatency, bufferedSeconds) {
    if (!lowLatency) return firstAudio ? 3 : 12;
    if (PREVIEW_FAST_START && PREVIEW_FIDELITY && PREVIEW_WIDE_BATCH) return 32;
    if (firstAudio || bufferedSeconds < 1.2) return 6;
    return 12;
}

async function runGenerationPipeline(
    voiceName,
    chunks,
    framesAfterEos,
    lowLatency = false,
    random = Math.random
) {
    const baseFlowState =
        voiceConditioningCache.get(voiceName);

    if (!baseFlowState) {
        throw new Error(
            "Voice state unavailable."
        );
    }

    const emptySeq = createTensor(
        "float32",
        new Float32Array(0),
        [1, 0, currentLatentDim]
    );

    const emptyTextEmb = createTensor(
        "float32",
        new Float32Array(0),
        [1, 0, currentConditioningDim]
    );

    let firstAudio = true;
    let firstAudioAt = null;
    let totalFrames = 0;
    let totalFlowTime = 0;
    let totalDecodeTime = 0;

    const generationStart = performance.now();

    for (
        let chunkIndex = 0;
        chunkIndex < chunks.length;
        chunkIndex++
    ) {
        if (!isGenerating) break;

        const flowState = cloneState(baseFlowState);

        const mimiState = initStateFromManifest(
            bundleMetadata.mimi_state_manifest
        );

        const ids = tokenizerProcessor.encodeIds(
            chunks[chunkIndex]
        );

        const textInput = createTensor(
            "int64",
            BigInt64Array.from(
                ids,
                id => BigInt(id)
            ),
            [1, ids.length]
        );

        const textResult =
            await textConditionerSession.run({
                token_ids: textInput
            });

        let textEmb =
            textResult[
                textConditionerSession.outputNames[0]
            ];

        if (textEmb.dims.length === 2) {
            textEmb = createTensor(
                "float32",
                new Float32Array(textEmb.data),
                [
                    1,
                    textEmb.dims[0],
                    textEmb.dims[1]
                ]
            );
        }

        const conditioned =
            await flowLmMainSession.run({
                sequence: emptySeq,
                text_embeddings: textEmb,
                ...flowState
            });

        updateStateFromManifestOutputs(
            flowState,
            conditioned,
            bundleMetadata.flow_lm_state_manifest
        );

        let currentLatent = createTensor(
            "float32",
            new Float32Array(currentLatentDim).fill(NaN),
            [1, 1, currentLatentDim]
        );

        let eosStep = null;
        let chunkStart = true;
        let pending = [];
        let chunkTime = 0;
        let chunkEnded = false;

        async function decodePending(last, chunkEnd = false) {
            if (!pending.length || !isGenerating) {
                return;
            }

            const frameCount = pending.length;

            const latents = new Float32Array(
                frameCount * currentLatentDim
            );

            pending.forEach((frame, index) => {
                latents.set(
                    frame,
                    index * currentLatentDim
                );
            });

            const start = performance.now();

            const result = await mimiDecoderSession.run({
                latent: createTensor(
                    "float32",
                    latents,
                    [1, frameCount, currentLatentDim]
                ),
                ...mimiState
            });

            const elapsed = performance.now() - start;

            totalDecodeTime += elapsed;
            chunkTime += elapsed;

            updateStateFromManifestOutputs(
                mimiState,
                result,
                bundleMetadata.mimi_state_manifest
            );

            if (!isGenerating) return;

            const audio = new Float32Array(
                result[
                    mimiDecoderSession.outputNames[0]
                ].data
            );

            emit(
                "audio_chunk",
                {
                    data: audio,
                    metrics: {
                        bbTime: 0,
                        decTime: 0,
                        chunkDuration:
                            audio.length / currentSampleRate,
                        genTimeSec: chunkTime / 1000,
                        isFirst: firstAudio,
                        isLast: last,
                        chunkEnd,
                        chunkStart
                    }
                },
                [audio.buffer]
            );

            if (firstAudio) firstAudioAt = performance.now();
            firstAudio = false;
            chunkStart = false;
            chunkTime = 0;
            pending = [];
        }

        for (let step = 0; step < MAX_FRAMES; step++) {
            if (!isGenerating) break;

            if (step > 0 && step % 4 === 0) {
                await delay(0);
            }

            const start = performance.now();

            const arResult = await flowLmMainSession.run({
                sequence: currentLatent,
                text_embeddings: emptyTextEmb,
                ...flowState
            });

            const elapsed = performance.now() - start;

            totalFlowTime += elapsed;
            chunkTime += elapsed;

            const conditioning =
                arResult.conditioning;

            const eosLogit =
                arResult.eos_logit.data[0];

            if (eosLogit > -4 && eosStep === null) {
                eosStep = step;
            }

            const shouldStop =
                eosStep !== null &&
                step >= eosStep + framesAfterEos;

            const latent = new Float32Array(
                currentLatentDim
            );

            sampleVoiceLatent(latent, voiceName, random);

            const dt = 1 / LSD_STEPS;
            const flowStart = performance.now();

            for (let i = 0; i < LSD_STEPS; i++) {
                const flowResult =
                    await flowLmFlowSession.run({
                        c: conditioning,
                        s: stTensors[i].s,
                        t: stTensors[i].t,
                        x: createTensor(
                            "float32",
                            latent,
                            [1, currentLatentDim]
                        )
                    });

                const direction =
                    flowResult.flow_dir.data;

                for (let j = 0; j < latent.length; j++) {
                    latent[j] += direction[j] * dt;
                }
            }

            const flowElapsed = performance.now() - flowStart;
            totalFlowTime += flowElapsed;
            chunkTime += flowElapsed;

            pending.push(
                new Float32Array(latent)
            );

            totalFrames++;

            currentLatent = createTensor(
                "float32",
                latent,
                [1, 1, currentLatentDim]
            );

            updateStateFromManifestOutputs(
                flowState,
                arResult,
                bundleMetadata.flow_lm_state_manifest
            );

            const finalFrame =
                shouldStop ||
                step === MAX_FRAMES - 1;

            const bufferedSeconds = firstAudioAt === null ? 0 : Math.max(
                0,
                // Assume the fastest client tempo when estimating queued time. A slower
                // client will simply have extra headroom; never overestimate it.
                (totalFrames - pending.length) * currentSamplesPerFrame / currentSampleRate / (lowLatency ? 1.10 : 1) -
                (performance.now() - firstAudioAt) / 1000
            );
            const threshold = playbackDecodeThreshold(firstAudio, lowLatency, bufferedSeconds);

            if (
                finalFrame ||
                pending.length >= threshold
            ) {
                await decodePending(
                    finalFrame &&
                    chunkIndex === chunks.length - 1,
                    finalFrame
                );
            }

            if (finalFrame) {
                chunkEnded = true;
                break;
            }
        }

        if (
            chunkEnded &&
            isGenerating &&
            chunkIndex < chunks.length - 1
        ) {
            const silence = new Float32Array(
                Math.max(
                    1,
                    Math.floor(
                        (lowLatency && voiceName === "custom" ? LOW_LATENCY_CUSTOM_GAP_SEC : CHUNK_GAP_SEC) * currentSampleRate
                    )
                )
            );

            emit(
                "audio_chunk",
                {
                    data: silence,
                    metrics: {
                        bbTime: 0,
                        decTime: 0,
                        chunkDuration:
                            silence.length / currentSampleRate,
                        genTimeSec: 0,
                        isFirst: false,
                        isLast: false,
                        isSilence: true
                    }
                },
                [silence.buffer]
            );
        }
    }

    if (!isGenerating) return;

    const totalTime =
        (performance.now() - generationStart) / 1000;

    const audioDuration =
        totalFrames *
        currentSamplesPerFrame /
        currentSampleRate;

    const genTime =
        (totalFlowTime + totalDecodeTime) / 1000;

    const rtfx =
        genTime > 0
            ? audioDuration / genTime
            : 0;

    emit("status", {
        status: `Finished (RTFx: ${rtfx.toFixed(2)}x)`,
        state: "idle",
        metrics: {
            rtfx,
            genTime,
            totalTime,
            audioDuration
        }
    });
}

/* MESSAGE INTERFACE */

self.onmessage = async function (event) {
    const {
        type,
        data = {}
    } = event.data || {};

    try {
        if (type === "load") {
            await loadBundle(
                DEFAULT_LANGUAGE,
                { initialLoad: true, customOnly: data.customOnly === true }
            );

            return;
        }

        if (type === "stop") {
            isGenerating = false;
            status("Stopped", "idle");
            return;
        }

        if (type === "set_language") {
            if (generationActive) {
                throw new Error(
                    "Stop generation before switching languages."
                );
            }

            await loadBundle(data.language);

            return;
        }

        if (!isReady) {
            throw new Error(
                "Models are not loaded yet."
            );
        }

        if (type === "encode_voice") {
            if (generationActive) {
                throw new Error(
                    "Stop generation before cloning a voice."
                );
            }

            const audio=data.audio instanceof Float32Array?data.audio:new Float32Array(data.audio);
            const cached=await restoreVoiceConditioning(audio,data.cacheReference===true);
            currentVoiceName = "custom";

            emit("voice_encoded", {
                voiceName: "custom",cached
            });

            status("Ready", "idle");

            return;
        }

        if (type === "set_voice") {
            if (generationActive) {
                throw new Error(
                    "Stop generation before switching voices."
                );
            }

            if (data.voiceName === "custom") {
                await ensureCustomVoiceCached();

            } else {
                await ensurePredefinedVoiceCached(
                    data.voiceName
                );
            }

            currentVoiceName = data.voiceName;

            emit("voice_set", {
                voiceName: currentVoiceName
            });

            status("Ready", "idle");

            return;
        }

        if (type === "generate") {
            if (generationActive) return;

            await startGeneration(
                data.text,
                data.voice || currentVoiceName,
                data.lowLatency === true,
                data.auditionSeed
            );
        }

    } catch (error) {
        console.error(
            "ALFRED // Inference error:",
            error
        );

        emit("error", {
            error: error.toString()
        });
    }
};

/* SYSTEM BOOT */

emit("status", {
    status: "Alfred inference engine started",
    state: "idle"
});

console.log(
    `ALFRED // INFERENCE ENGINE BUILD ${BUILD}`
);

console.log(
    "ALFRED // GATEWAY:",
    HF_CDN_BASE
);


