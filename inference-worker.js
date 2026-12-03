
"use strict";

const ORT_VERSION = "1.18.0";
const ORT_CDN_BASE =
    `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

const HF_CDN_BASE =
    "https://huggingface.co/spaces/KevinAHM/pocket-tts-web/resolve/main";

const DEFAULT_LANGUAGE = "english_2026-04";

const LANGUAGE_BUNDLES = [
    "english_2026-04",
    "german",
    "italian",
    "portuguese",
    "spanish"
];

const MODEL_STEMS = {
    mimi_encoder: "mimi_encoder_int8.onnx",
    text_conditioner: "text_conditioner_int8.onnx",
    flow_lm_main: "flow_lm_main_int8.onnx",
    flow_lm_flow: "flow_lm_flow_int8.onnx",
    mimi_decoder: "mimi_decoder_int8.onnx"
};

const MAX_FRAMES = 500;
const CHUNK_GAP_SEC = 0.25;
const LSD_STEPS = 1;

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

function emit(type, payload = {}, transfers) {
    self.postMessage(
        { type, ...payload },
        transfers || []
    );
}

function status(text, state = "loading") {
    emit("status", {
        status: text,
        state
    });
}

function checkIsIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (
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

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function bundlePath(language, filename) {
    return `${HF_CDN_BASE}/onnx/${language}/${filename}`;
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
                    "ONNX download failed: " + response.status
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
        runtime.env.wasm.numThreads = 1;
        runtime.env.wasm.simd = false;
        runtime.env.wasm.proxy = false;
    } else {
        runtime.env.wasm.simd = true;

        runtime.env.wasm.numThreads =
            self.crossOriginIsolated
                ? Math.min(
                    navigator.hardwareConcurrency || 4,
                    8
                )
                : 1;
    }

    precomputeFlowBuffers();

    runtimeReady = true;

    status("ONNX Runtime initialized", "idle");

    console.log(
        "ALFRED // ONNX Runtime initialized"
    );
}

function createTensor(dtype, data, dims) {
    if (!runtime) {
        throw new Error("ONNX Runtime not initialized.");
    }

    return new runtime.Tensor(dtype, data, dims);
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
        importScripts("./sentencepiece.js?v=2.0.5");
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
    const size = shape.reduce((a, b) => a * b, 1);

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
            return new BigInt64Array(source.data);
        }

        if (entry.dtype === "bool") {
            return new Uint8Array(source.data);
        }

        return new Float32Array(source.data);
    }

    if (source.shape.length !== targetShape.length) {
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

        target[targetIndex(indices)] =
            source.data[sourceIndex];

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
        value = BigInt(moduleState.current_end.shape[0]);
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

    return createTensor("float32", data, dims);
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
        throw new Error("No custom voice loaded.");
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

    const match = header.match(/\(\s*([0-9,\s]+)\)/);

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
            new Uint8Array(buffer, offset, nameLength)
        );

        offset += nameLength;

        const tensorCount = view.getUint16(offset, true);
        offset += 2;

        const tensors = {};

        for (let j = 0; j < tensorCount; j++) {
            const keyLength = view.getUint16(offset, true);
            offset += 2;

            const key = decoder.decode(
                new Uint8Array(buffer, offset, keyLength)
            );

            offset += keyLength;

            const dtypeCode = view.getUint8(offset++);
            const rank = view.getUint8(offset++);

            const shape = [];

            for (let k = 0; k < rank; k++) {
                shape.push(view.getUint32(offset, true));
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
        options.graphOptimizationLevel = "disabled";
    }

    return options;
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
        await releaseSession(session);
    }

    mimiEncoderSession = null;
    textConditionerSession = null;
    flowLmMainSession = null;
    flowLmFlowSession = null;
    mimiDecoderSession = null;

    voiceConditioningCache.clear();
}

async function loadModel(language, name, number) {
    status(`Loading model ${number}/4...`);

    try {
        return await runtime.InferenceSession.create(
            bundlePath(language, MODEL_STEMS[name]),
            getSessionOptions()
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

    mimiEncoderSession =
        await runtime.InferenceSession.create(
            bundlePath(
                currentLanguage,
                MODEL_STEMS.mimi_encoder
            ),
            getSessionOptions()
        );

    status("Voice encoder ready", "idle");
}

async function encodeVoiceAudio(audioData) {
    await ensureEncoderSessionLoaded();

    const audio = audioData instanceof Float32Array
        ? audioData
        : new Float32Array(audioData);

    if (!audio.length) {
        throw new Error("Empty audio recording.");
    }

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

    if (lowMemoryMode()) {
        await releaseSession(mimiEncoderSession);
        mimiEncoderSession = null;
    }

    return {
        data,
        shape: dims
    };
}

/* LANGUAGE BUNDLE */

async function loadBundle(
    language,
    { initialLoad = false } = {}
) {
    if (!LANGUAGE_BUNDLES.includes(language)) {
        throw new Error("Unsupported language.");
    }

    if (isLoading) {
        throw new Error("Models are already loading.");
    }

    isLoading = true;
    isReady = false;

    try {
        await loadOrt();

        status(`Loading ${language} bundle...`);

        const metadataResponse = await fetch(
            bundlePath(language, "bundle.json")
        );

        if (!metadataResponse.ok) {
            throw new Error(
                "Unable to download bundle metadata."
            );
        }

        bundleMetadata = await metadataResponse.json();

        currentLanguage = language;

        currentSampleRate = Number(
            bundleMetadata.sample_rate
        );

        currentSamplesPerFrame = Number(
            bundleMetadata.samples_per_frame
        );

        currentLatentDim = Number(
            bundleMetadata.latent_dim
        );

        currentConditioningDim = Number(
            bundleMetadata.conditioning_dim
        );

        currentMaxTokenPerChunk = Number(
            bundleMetadata.max_token_per_chunk || 50
        );

        await releaseModels();

        textConditionerSession = await loadModel(
            language,
            "text_conditioner",
            1
        );

        await delay(500);

        flowLmMainSession = await loadModel(
            language,
            "flow_lm_main",
            2
        );

        await delay(500);

        flowLmFlowSession = await loadModel(
            language,
            "flow_lm_flow",
            3
        );

        await delay(500);

        mimiDecoderSession = await loadModel(
            language,
            "mimi_decoder",
            4
        );

        status("Loading tokenizer...");

        const tokenizerResponse = await fetch(
            bundlePath(
                language,
                bundleMetadata.tokenizer_file
            )
        );

        if (!tokenizerResponse.ok) {
            throw new Error("Tokenizer download failed.");
        }

        const tokenizerBuffer =
            await tokenizerResponse.arrayBuffer();

        ensureSentencepieceLoaded();

        tokenizerProcessor =
            new self.SentencePieceProcessor();

        await tokenizerProcessor.loadFromArrayBuffer(
            tokenizerBuffer
        );

        bosBeforeVoice = null;

        if (bundleMetadata.bos_before_voice_file) {
            const response = await fetch(
                bundlePath(
                    language,
                    bundleMetadata.bos_before_voice_file
                )
            );

            if (response.ok) {
                bosBeforeVoice = parseNpyFloat32(
                    await response.arrayBuffer()
                );
            }
        }

        status("Loading voice profiles...");

        predefinedVoiceRecords = {};

        const voicesResponse = await fetch(
            bundlePath(language, "voices.bin")
        );

        if (voicesResponse.ok) {
            predefinedVoiceRecords =
                parseVoiceStatesBin(
                    await voicesResponse.arrayBuffer()
                );
        }

        voiceConditioningCache = new Map();

        const availableVoices = Object.keys(
            predefinedVoiceRecords
        );

        const defaultVoice =
            availableVoices.includes("alba")
                ? "alba"
                : availableVoices[0] || null;

        currentVoiceName = defaultVoice;

        if (defaultVoice) {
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
            voices:
                bundleMetadata.predefined_voices ||
                availableVoices,
            defaultVoice,
            language
        });

        emit("bundle_loaded", {
            language,
            sampleRate: currentSampleRate,
            initialLoad
        });

        status("Ready", "idle");

        emit("model_status", {
            status: "ready",
            text: `Ready (${language})`
        });

        if (initialLoad) {
            emit("loaded");
        }

    } catch (error) {
        isReady = false;

        try {
            await releaseModels();
        } catch (cleanupError) {
            console.warn(cleanupError);
        }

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

function splitIntoBestSentences(text) {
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

async function startGeneration(text, voiceName) {
    isGenerating = true;

    status("Generating...", "running");

    emit("generation_started", {
        data: {
            time: performance.now()
        }
    });

    try {
        const {
            chunks,
            framesAfterEos
        } = splitIntoBestSentences(text);

        if (!chunks.length) {
            throw new Error("No text supplied.");
        }

        if (voiceName === "custom") {
            await ensureCustomVoiceCached();
        } else {
            await ensurePredefinedVoiceCached(voiceName);
        }

        currentVoiceName = voiceName;

        await runGenerationPipeline(
            voiceName,
            chunks,
            framesAfterEos
        );

    } catch (error) {
        emit("error", {
            error: error.toString()
        });

    } finally {
        if (isGenerating) {
            emit("stream_ended");
            status("Finished", "idle");
        }

        isGenerating = false;
    }
}

async function runGenerationPipeline(
    voiceName,
    chunks,
    framesAfterEos
) {
    const baseFlowState =
        voiceConditioningCache.get(voiceName);

    if (!baseFlowState) {
        throw new Error("Voice state unavailable.");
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
                ids.map(id => BigInt(id))
            ),
            [1, ids.length]
        );

        const textResult =
            await textConditionerSession.run({
                token_ids: textInput
            });

        let textEmb =
            textResult[textConditionerSession.outputNames[0]];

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

        async function decodePending(last) {
            if (!pending.length) return;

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

            const audio = new Float32Array(
                result[mimiDecoderSession.outputNames[0]].data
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
                        chunkStart
                    }
                },
                [audio.buffer]
            );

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

            const conditioning = arResult.conditioning;

            const eosLogit = arResult.eos_logit.data[0];

            if (eosLogit > -4 && eosStep === null) {
                eosStep = step;
            }

            const shouldStop =
                eosStep !== null &&
                step >= eosStep + framesAfterEos;

            const latent = new Float32Array(
                currentLatentDim
            );

            const std = Math.sqrt(0.7);

            for (let i = 0; i < latent.length; i++) {
                let u = 0;
                let v = 0;

                while (u === 0) u = Math.random();
                while (v === 0) v = Math.random();

                latent[i] =
                    Math.sqrt(-2 * Math.log(u)) *
                    Math.cos(2 * Math.PI * v) *
                    std;
            }

            const dt = 1 / LSD_STEPS;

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
                shouldStop || step === MAX_FRAMES - 1;

            const threshold = firstAudio ? 3 : 12;

            if (
                finalFrame ||
                pending.length >= threshold
            ) {
                await decodePending(
                    finalFrame &&
                    chunkIndex === chunks.length - 1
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
                        CHUNK_GAP_SEC * currentSampleRate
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
                { initialLoad: true }
            );

            return;
        }

        if (type === "stop") {
            isGenerating = false;
            status("Stopped", "idle");
            return;
        }

        if (type === "set_language") {
            if (isGenerating) {
                throw new Error(
                    "Stop generation before switching languages."
                );
            }

            await loadBundle(data.language);

            return;
        }

        if (!isReady) {
            throw new Error("Models are not loaded yet.");
        }

        if (type === "encode_voice") {
            if (isGenerating) {
                throw new Error(
                    "Stop generation before cloning a voice."
                );
            }

            customVoiceEmbedding =
                await encodeVoiceAudio(data.audio);

            currentVoiceName = "custom";

            await ensureCustomVoiceCached({
                force: true
            });

            emit("voice_encoded", {
                voiceName: "custom"
            });

            status("Ready", "idle");

            return;
        }

        if (type === "set_voice") {
            if (isGenerating) {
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
            if (isGenerating) return;

            await startGeneration(
                data.text,
                data.voice || currentVoiceName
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

emit("status", {
    status: "Alfred inference engine started",
    state: "idle"
});

console.log(
    "ALFRED // INFERENCE ENGINE BUILD 45"
);
