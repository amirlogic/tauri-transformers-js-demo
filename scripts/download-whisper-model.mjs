import { createWriteStream } from "node:fs";
import { copyFile, mkdir, rename, rm, stat, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const modelRevision = "5332fcc35e32a33b86612b9a57a89be7906102b1";
const kokoroModelId = "onnx-community/Kokoro-82M-v1.0-ONNX";
const kokoroModelRevision = "1939ad2a8e416c0acfeecc08a694d14ef25f2231";
const modelDirectory = fileURLToPath(
  new URL("../src/models/Xenova/whisper-tiny/", import.meta.url),
);
const kokoroModelDirectory = fileURLToPath(
  new URL("../src/models/onnx-community/Kokoro-82M-v1.0-ONNX/", import.meta.url),
);
const onnxRuntimeDist = fileURLToPath(
  new URL("../node_modules/onnxruntime-web/dist/", import.meta.url),
);
const onnxRuntimeBundleDirectory = fileURLToPath(
  new URL("../src/vendor/onnxruntime-web/", import.meta.url),
);
const transformersDist = fileURLToPath(
  new URL("../node_modules/@huggingface/transformers/dist/", import.meta.url),
);
const transformersBundleDirectory = fileURLToPath(
  new URL("../src/vendor/transformers/", import.meta.url),
);
const kokoroDist = fileURLToPath(
  new URL("../node_modules/kokoro-js/dist/", import.meta.url),
);
const kokoroBundleDirectory = fileURLToPath(
  new URL("../src/vendor/kokoro/", import.meta.url),
);

const modelFiles = [
  ["config.json", 2248],
  ["generation_config.json", 3716],
  ["merges.txt", 493869],
  ["normalizer.json", 52666],
  ["onnx/decoder_model_merged_quantized.onnx", 30727765],
  ["onnx/encoder_model_quantized.onnx", 10124910],
  ["preprocessor_config.json", 339],
  ["special_tokens_map.json", 2194],
  ["tokenizer.json", 2480466],
  ["tokenizer_config.json", 282683],
  ["vocab.json", 1036584],
];

const kokoroVoices = [
  "af_heart", "af_bella", "af_nicole", "af_sarah", "af_sky", "am_adam",
  "am_michael", "bf_alice", "bf_emma", "bm_george", "bm_lewis",
];
const kokoroModelFiles = [
  ["config.json", 44],
  ["onnx/model_quantized.onnx", 92361116],
  ["tokenizer.json", 3497],
  ["tokenizer_config.json", 113],
  ...kokoroVoices.map((voice) => [`voices/${voice}.bin`, 522240]),
];

async function downloadModelFile(modelId, revision, directory, path, expectedSize) {
  const destination = join(directory, path);
  await mkdir(dirname(destination), { recursive: true });

  try {
    const existing = await stat(destination);
    if (existing.size === expectedSize) {
      console.log(`Using cached ${path}`);
      return;
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const url = `https://huggingface.co/${modelId}/resolve/${revision}/${path}`;
  console.log(`Downloading ${path}`);
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download ${path}: ${response.status} ${response.statusText}`);
  }

  const temporaryPath = `${destination}.${process.pid}.part`;
  try {
    await pipeline(
      Readable.fromWeb(response.body),
      createWriteStream(temporaryPath, { flags: "w" }),
    );

    const downloaded = await stat(temporaryPath);
    if (downloaded.size !== expectedSize) {
      throw new Error(
        `Downloaded ${path} has ${downloaded.size} bytes; expected ${expectedSize}.`,
      );
    }

    await rename(temporaryPath, destination);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

await mkdir(modelDirectory, { recursive: true });
for (const [path, expectedSize] of modelFiles) {
  await downloadModelFile(
    "Xenova/whisper-tiny",
    modelRevision,
    modelDirectory,
    path,
    expectedSize,
  );
}

await mkdir(kokoroModelDirectory, { recursive: true });
for (const [path, expectedSize] of kokoroModelFiles) {
  await downloadModelFile(
    kokoroModelId,
    kokoroModelRevision,
    kokoroModelDirectory,
    path,
    expectedSize,
  );
}

const runtimeFiles = [
  "ort.webgpu.min.mjs",
  "ort-wasm-simd-threaded.asyncify.mjs",
  "ort-wasm-simd-threaded.asyncify.wasm",
];

await mkdir(onnxRuntimeBundleDirectory, { recursive: true });
for (const file of runtimeFiles) {
  const source = join(onnxRuntimeDist, file);
  const destination = join(onnxRuntimeBundleDirectory, file);
  await copyFile(source, destination);
  console.log(`Bundled ONNX Runtime ${file}`);
}

const transformersBundle = "transformers.web.min.js";
await mkdir(transformersBundleDirectory, { recursive: true });
await copyFile(
  join(transformersDist, transformersBundle),
  join(transformersBundleDirectory, transformersBundle),
);
console.log(`Bundled Transformers.js ${transformersBundle}`);

const kokoroBundle = "kokoro.web.js";
await mkdir(kokoroBundleDirectory, { recursive: true });
let kokoroBundleContents = await readFile(join(kokoroDist, kokoroBundle), "utf8");
const remoteVoiceUrl = `https://huggingface.co/${kokoroModelId}/resolve/main/voices`;
const localVoiceUrl = 'new URL("../../models/onnx-community/Kokoro-82M-v1.0-ONNX/voices",import.meta.url).href';
const remoteVoiceUrlCount = kokoroBundleContents.split(remoteVoiceUrl).length - 1;
if (remoteVoiceUrlCount !== 1) {
  throw new Error(`Expected one Kokoro voice URL in ${kokoroBundle}; found ${remoteVoiceUrlCount}.`);
}
kokoroBundleContents = kokoroBundleContents.replace(
  `"${remoteVoiceUrl}"`,
  localVoiceUrl,
);

const originalEnvExport =
  "const Mf={set wasmPaths(e){Wg.backends.onnx.wasm.wasmPaths=e},get wasmPaths(){return Wg.backends.onnx.wasm.wasmPaths}};export{Ef as KokoroTTS,kf as TextSplitterStream,Mf as env};";
const localEnvExport =
  "const Mf={set allowLocalModels(e){Wg.allowLocalModels=e},set allowRemoteModels(e){Wg.allowRemoteModels=e},set localModelPath(e){Wg.localModelPath=e},set wasmPaths(e){Wg.backends.onnx.wasm.wasmPaths=e},get wasmPaths(){return Wg.backends.onnx.wasm.wasmPaths}};export{Ef as KokoroTTS,kf as TextSplitterStream,Mf as env};";
if (!kokoroBundleContents.includes(originalEnvExport)) {
  throw new Error(`Could not configure local model loading in ${kokoroBundle}.`);
}
kokoroBundleContents = kokoroBundleContents.replace(originalEnvExport, localEnvExport);
await writeFile(
  join(kokoroBundleDirectory, kokoroBundle),
  kokoroBundleContents,
);
console.log(`Bundled Kokoro.js ${kokoroBundle}`);

console.log("Whisper and Kokoro model files and speech runtimes are ready.");
