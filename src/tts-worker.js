import { env, KokoroTTS, TextSplitterStream } from "./vendor/kokoro/kokoro.web.js";

const wasmDirectory = new URL("./vendor/onnxruntime-web/", import.meta.url);
env.wasmPaths = {
  mjs: new URL("ort-wasm-simd-threaded.asyncify.mjs", wasmDirectory).href,
  wasm: new URL("ort-wasm-simd-threaded.asyncify.wasm", wasmDirectory).href,
};
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = new URL("./models/", import.meta.url).href;

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
let ttsPromise;
let activeRequestId;

function loadTts() {
  if (!ttsPromise) {
    ttsPromise = KokoroTTS.from_pretrained(MODEL_ID, {
      dtype: "q8",
      device: "wasm",
      progress_callback: ({ status, file, progress }) => {
        self.postMessage({
          type: "progress",
          id: activeRequestId,
          status,
          file,
          progress,
        });
      },
    }).catch((error) => {
      ttsPromise = undefined;
      throw error;
    });
  }
  return ttsPromise;
}

function createWavBlob(audioChunks, sampleRate) {
  const sampleCount = audioChunks.reduce((total, chunk) => total + chunk.length, 0);
  if (sampleCount === 0 || !Number.isFinite(sampleRate)) {
    throw new Error("Kokoro did not return playable audio.");
  }

  const buffer = new ArrayBuffer(44 + sampleCount * 2);
  const view = new DataView(buffer);
  const writeText = (offset, text) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };

  writeText(0, "RIFF");
  view.setUint32(4, 36 + sampleCount * 2, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, sampleCount * 2, true);

  let offset = 44;
  for (const chunk of audioChunks) {
    for (const sample of chunk) {
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, clamped < 0 ? clamped * 32768 : clamped * 32767, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: "audio/wav" });
}

self.addEventListener("message", async ({ data }) => {
  const { id, text, voice } = data;
  activeRequestId = id;

  try {
    const modelLoadStartedAt = performance.now();
    const tts = await loadTts();
    const modelLoadMs = performance.now() - modelLoadStartedAt;
    self.postMessage({ type: "stage", id, stage: "generating", device: "webgpu", modelLoadMs });

    const generationStartedAt = performance.now();
    const audioChunks = [];
    let sampleRate;
    const textStream = new TextSplitterStream();
    textStream.push(text);
    textStream.close();
    for await (const { audio } of tts.stream(textStream, { voice })) {
      if (!(audio.audio instanceof Float32Array)) {
        throw new Error("Kokoro returned an unsupported audio format.");
      }
      audioChunks.push(audio.audio);
      sampleRate = audio.sampling_rate;
    }

    const audio = createWavBlob(audioChunks, sampleRate);
    self.postMessage({
      type: "complete",
      id,
      audio,
      generationMs: performance.now() - generationStartedAt,
      modelLoadMs,
    });
  } catch (error) {
    self.postMessage({
      type: "error",
      id,
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    activeRequestId = undefined;
  }
});
