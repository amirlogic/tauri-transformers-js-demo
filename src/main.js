const MODEL_ID = "Xenova/whisper-tiny";

const audioInput = document.getElementById("audio-file");
const selectedAudio = document.getElementById("selected-audio");
const fileName = document.getElementById("file-name");
const audioPreview = document.getElementById("audio-preview");
const recordButton = document.getElementById("record-button");
const recordButtonLabel = document.getElementById("record-button-label");
const recordingTimer = document.getElementById("recording-timer");
const recordingTime = document.getElementById("recording-time");
const languageSelect = document.getElementById("language-select");
const transcribeButton = document.getElementById("transcribe-button");
const buttonLabel = document.getElementById("button-label");
const buttonSpinner = document.getElementById("button-spinner");
const attachAudioButton = document.getElementById("attach-audio-button");
const apiUrlInput = document.getElementById("api-url");
const apiPortInput = document.getElementById("api-port");
const modelNameInput = document.getElementById("model-name");
const ttsVoiceSelect = document.getElementById("tts-voice");
const chatMessages = document.getElementById("chat-messages");
const emptyChat = document.getElementById("empty-chat");
const chatInput = document.getElementById("chat-input");
const sendButton = document.getElementById("send-button");
const sendButtonLabel = document.getElementById("send-button-label");
const sendButtonIcon = document.getElementById("send-button-icon");
const sendButtonSpinner = document.getElementById("send-button-spinner");
const statusArea = document.getElementById("status-area");
const statusMessage = document.getElementById("status-message");
const progressTrack = document.getElementById("progress-track");
const progressBar = document.getElementById("progress-bar");
const progressLabel = document.getElementById("progress-label");

let selectedFile;
let audioUrl;
let transcriberPromise;
let isBusy = false;
let conversation = [];
let ttsWorker;
let ttsRequestId = 0;
const pendingTtsRequests = new Map();
const speechUrls = new Set();
let isRecording = false;
let recordingStream;
let mediaRecorder;
let recordingChunks = [];
let recordingError;
let recordingStartedAt;
let recordingInterval;

const whisperLanguages = [
  "english", "chinese", "german", "spanish", "russian", "korean", "french", "japanese",
  "portuguese", "turkish", "polish", "catalan", "dutch", "arabic", "swedish", "italian",
  "indonesian", "hindi", "finnish", "vietnamese", "hebrew", "ukrainian", "greek", "malay",
  "czech", "romanian", "danish", "hungarian", "tamil", "norwegian", "thai", "urdu",
  "croatian", "bulgarian", "lithuanian", "latin", "maori", "malayalam", "welsh", "slovak",
  "telugu", "persian", "latvian", "bengali", "serbian", "azerbaijani", "slovenian", "kannada",
  "estonian", "macedonian", "breton", "basque", "icelandic", "armenian", "nepali", "mongolian",
  "bosnian", "kazakh", "albanian", "swahili", "galician", "marathi", "punjabi", "sinhala",
  "khmer", "shona", "yoruba", "somali", "afrikaans", "occitan", "georgian", "belarusian",
  "tajik", "sindhi", "gujarati", "amharic", "yiddish", "lao", "uzbek", "faroese",
  "haitian creole", "pashto", "turkmen", "nynorsk", "maltese", "sanskrit", "luxembourgish",
  "myanmar", "tibetan", "tagalog", "malagasy", "assamese", "tatar", "hawaiian", "lingala",
  "hausa", "bashkir", "javanese", "sundanese",
];

for (const language of whisperLanguages) {
  const label = language.replace(/\b\w/g, (letter) => letter.toUpperCase());
  languageSelect.add(new Option(label, language));
}

function setStatus(message, type = "info") {
  statusArea.hidden = !message;
  statusArea.dataset.type = type;
  statusMessage.textContent = message;
}

function setProgress(progress, label) {
  progressTrack.hidden = false;
  progressBar.style.width = `${Math.max(0, Math.min(100, progress))}%`;
  progressTrack.setAttribute("aria-valuenow", String(Math.round(progress)));
  progressLabel.textContent = label;
}

function setBusy(busy, label = "Transcribe & send") {
  isBusy = busy;
  audioInput.disabled = busy;
  attachAudioButton.disabled = busy;
  languageSelect.disabled = busy;
  ttsVoiceSelect.disabled = busy;
  recordButton.disabled = busy || isRecording;
  transcribeButton.disabled = busy || !selectedFile || isRecording;
  chatInput.disabled = busy;
  sendButton.disabled = busy || chatInput.value.trim().length === 0;
  buttonLabel.textContent = label;
  buttonSpinner.hidden = !busy;
  sendButtonLabel.textContent = busy ? "Thinking…" : "Send";
  sendButtonIcon.hidden = busy;
  sendButtonSpinner.hidden = !busy;
}

function setAudioFile(file) {
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  selectedFile = file;
  audioUrl = URL.createObjectURL(file);
  audioPreview.src = audioUrl;
  fileName.textContent = file.name;
  selectedAudio.hidden = false;
  progressTrack.hidden = true;
  progressLabel.textContent = "";
  setStatus("");
  transcribeButton.disabled = isBusy || isRecording;
}

function appendMessage(role, content, { pending = false } = {}) {
  emptyChat.hidden = true;
  const message = document.createElement("div");
  message.className = "chat-message";
  message.dataset.role = role;
  message.textContent = content;
  if (pending) message.classList.add("is-pending");
  chatMessages.append(message);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  return message;
}

function getTtsWorker() {
  if (ttsWorker) return ttsWorker;

  ttsWorker = new Worker(new URL("./tts-worker.js", import.meta.url), { type: "module" });
  ttsWorker.addEventListener("message", ({ data }) => {
    const request = pendingTtsRequests.get(data.id);
    if (!request) return;

    if (data.type === "progress") {
      if (data.status === "progress" && Number.isFinite(data.progress)) {
        const percent = Math.round(data.progress);
        setStatus(`Loading Kokoro model${data.file ? ` · ${data.file}` : ""}`);
        setProgress(percent, `${percent}%`);
      } else if (data.status === "initiate") {
        setStatus(`Preparing Kokoro model${data.file ? ` · ${data.file}` : ""}`);
        progressTrack.hidden = true;
      }
      return;
    }

    if (data.type === "stage") {
      progressTrack.hidden = true;
      progressLabel.textContent = "";
      const modelLoadTime = Number.isFinite(data.modelLoadMs)
        ? ` · model setup ${(data.modelLoadMs / 1000).toFixed(1)}s`
        : "";
      setStatus(`Generating speech with Kokoro…${modelLoadTime}`);
      return;
    }

    pendingTtsRequests.delete(data.id);
    if (data.type === "complete") {
      request.resolve(data);
    } else if (data.type === "error") {
      request.reject(new Error(data.message));
    }
  });

  ttsWorker.addEventListener("error", (event) => {
    console.error("Kokoro worker failed:", event.error || event.message);
    const error = new Error(event.message || "The Kokoro worker failed.");
    for (const request of pendingTtsRequests.values()) request.reject(error);
    pendingTtsRequests.clear();
    ttsWorker.terminate();
    ttsWorker = undefined;
  });

  return ttsWorker;
}

function generateSpeech(text, voice) {
  const worker = getTtsWorker();
  const id = ++ttsRequestId;
  return new Promise((resolve, reject) => {
    pendingTtsRequests.set(id, { resolve, reject });
    worker.postMessage({ type: "generate", id, text, voice });
  });
}

async function addSpeechPlayer(messageElement, text) {
  try {
    setStatus("Loading bundled Kokoro text-to-speech model.");
    progressTrack.hidden = true;
    progressLabel.textContent = "";
    const result = await generateSpeech(text, ttsVoiceSelect.value);
    const audioUrl = URL.createObjectURL(result.audio);
    speechUrls.add(audioUrl);

    const player = document.createElement("audio");
    player.className = "speech-player";
    player.controls = true;
    player.preload = "metadata";
    player.src = audioUrl;
    messageElement.append(player);

    try {
      await player.play();
      setStatus(`Reply is playing · Kokoro synthesis ${(result.generationMs / 1000).toFixed(1)}s.`, "success");
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        setStatus(`Speech is ready · Kokoro synthesis ${(result.generationMs / 1000).toFixed(1)}s. Press play to hear the reply.`, "success");
      } else {
        throw error;
      }
    }
  } catch (error) {
    console.error("Kokoro speech generation failed:", error);
    setStatus(`Reply received, but speech generation failed: ${error instanceof Error ? error.message : String(error)}`, "error");
  } finally {
    progressTrack.hidden = true;
    progressLabel.textContent = "";
  }
}

function getChatCompletionsUrl() {
  let baseUrl;
  try {
    baseUrl = new URL(apiUrlInput.value.trim());
  } catch {
    throw new Error("Enter a valid API address.");
  }

  if (!["http:", "https:"].includes(baseUrl.protocol)) {
    throw new Error("The API address must use HTTP or HTTPS.");
  }

  const port = Number(apiPortInput.value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Enter a port number between 1 and 65535.");
  }
  baseUrl.port = String(port);

  return `${baseUrl.href.replace(/\/+$/, "")}/v1/chat/completions`;
}

async function requestAssistantResponse(userText) {
  const model = modelNameInput.value.trim();
  if (!model) throw new Error("Enter a model name.");

  conversation.push({ role: "user", content: userText });
  appendMessage("user", userText);
  const pendingMessage = appendMessage("assistant", "The model is thinking…", { pending: true });

  try {
    const response = await fetch(getChatCompletionsUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "You are a helpful assistant." },
          ...conversation,
        ],
        max_tokens: 512,
        stream: false,
      }),
    });

    const responseText = await response.text();
    let data;
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error(response.ok ? "The API returned an invalid response." : `API request failed (${response.status}).`);
    }

    if (!response.ok) {
      const detail = data?.error?.message || data?.message || `HTTP ${response.status}`;
      throw new Error(`API request failed: ${detail}`);
    }

    const assistantText = data?.choices?.[0]?.message?.content;
    if (typeof assistantText !== "string" || assistantText.trim().length === 0) {
      throw new Error("The API response did not contain an assistant message.");
    }

    pendingMessage.textContent = assistantText.trim();
    pendingMessage.classList.remove("is-pending");
    conversation.push({ role: "assistant", content: assistantText.trim() });
    await addSpeechPlayer(pendingMessage, assistantText.trim());
  } catch (error) {
    pendingMessage.remove();
    conversation.pop();
    throw error;
  }
}

async function sendChatMessage(text) {
  const message = text.trim();
  if (!message || isBusy) return;

  chatInput.value = "";
  setBusy(true);
  setStatus(`Sending message to ${modelNameInput.value.trim() || "the model"}…`);
  try {
    await requestAssistantResponse(message);
  } catch (error) {
    console.error("Chat request failed:", error);
    setStatus(`Could not get a response: ${error instanceof Error ? error.message : String(error)}`, "error");
  } finally {
    setBusy(false);
  }
}

function formatRecordingTime(milliseconds) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function updateRecordingTime() {
  recordingTime.textContent = formatRecordingTime(Date.now() - recordingStartedAt);
}

function stopRecordingStream() {
  recordingStream?.getTracks().forEach((track) => track.stop());
  recordingStream = undefined;
  clearInterval(recordingInterval);
  recordingInterval = undefined;
}

async function startRecording() {
  if (isBusy || isRecording) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    setStatus("Microphone recording is not supported by this browser.", "error");
    return;
  }

  isRecording = true;
  recordButton.disabled = true;
  audioInput.disabled = true;
  attachAudioButton.disabled = true;
  transcribeButton.disabled = true;
  recordButtonLabel.textContent = "Requesting microphone…";
  recordButton.setAttribute("aria-label", "Requesting microphone");
  setStatus("Waiting for microphone permission.");

  try {
    recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = [
      "audio/webm;codecs=opus",
      "audio/ogg;codecs=opus",
      "audio/mp4",
    ].find((type) => MediaRecorder.isTypeSupported(type));
    mediaRecorder = new MediaRecorder(recordingStream, mimeType ? { mimeType } : undefined);
    recordingChunks = [];
    recordingError = undefined;

    mediaRecorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) recordingChunks.push(event.data);
    });
    mediaRecorder.addEventListener("error", (event) => {
      console.error("Microphone recording failed:", event.error);
      recordingError = event.error?.message ?? "Unknown microphone error.";
    });
    mediaRecorder.addEventListener("stop", () => {
      const recordedType = mediaRecorder.mimeType || recordingChunks[0]?.type || "audio/webm";
      const extension = recordedType.includes("ogg") ? "ogg" : recordedType.includes("mp4") ? "m4a" : "webm";
      const recordedFile = new File(recordingChunks, `microphone-recording.${extension}`, {
        type: recordedType,
      });

      stopRecordingStream();
      mediaRecorder = undefined;
      isRecording = false;
      recordButton.disabled = isBusy;
      audioInput.disabled = isBusy;
      attachAudioButton.disabled = isBusy;
      recordButton.classList.remove("is-recording");
      recordButton.setAttribute("aria-pressed", "false");
      recordButton.setAttribute("aria-label", "Record audio");
      recordButton.title = "Record audio";
      recordButtonLabel.textContent = "Record audio";
      recordingTimer.hidden = true;

      if (recordingError) {
        setStatus(`Recording failed: ${recordingError}`, "error");
        recordingChunks = [];
        return;
      }

      if (recordedFile.size === 0) {
        setStatus("No audio was captured. Check microphone access and try again.", "error");
        return;
      }

      setAudioFile(recordedFile);
      void transcribeAndSendAudio();
    });

    mediaRecorder.start();
    recordingStartedAt = Date.now();
    recordingTimer.hidden = false;
    recordingTime.textContent = "00:00";
    recordButton.disabled = false;
    recordButton.classList.add("is-recording");
    recordButton.setAttribute("aria-pressed", "true");
    recordButton.setAttribute("aria-label", "Stop recording");
    recordButton.title = "Stop recording";
    recordButtonLabel.textContent = "Stop recording";
    recordingInterval = setInterval(updateRecordingTime, 1000);
    setStatus("Recording from microphone…");
  } catch (error) {
    stopRecordingStream();
    isRecording = false;
    mediaRecorder = undefined;
    recordButton.disabled = isBusy;
    audioInput.disabled = isBusy;
    attachAudioButton.disabled = isBusy;
    transcribeButton.disabled = isBusy || !selectedFile;
    recordButton.classList.remove("is-recording");
    recordButton.setAttribute("aria-pressed", "false");
    recordButton.setAttribute("aria-label", "Record audio");
    recordButton.title = "Record audio";
    recordButtonLabel.textContent = "Record audio";
    recordingTimer.hidden = true;
    console.error("Could not start microphone recording:", error);
    const message = error instanceof Error ? error.message : String(error);
    setStatus(`Could not access the microphone: ${message}`, "error");
  }
}

function loadTranscriber() {
  if (!transcriberPromise) {
    transcriberPromise = import("./vendor/transformers/transformers.web.min.js")
      .then(({ env, pipeline }) => {
        env.allowLocalModels = true;
        env.localModelPath = new URL("./models/", import.meta.url).href;
        const wasmDirectory = new URL("./vendor/onnxruntime-web/", import.meta.url);
        env.backends.onnx.wasm.wasmPaths = {
          mjs: new URL("ort-wasm-simd-threaded.asyncify.mjs", wasmDirectory).href,
          wasm: new URL("ort-wasm-simd-threaded.asyncify.wasm", wasmDirectory).href,
        };

        return pipeline("automatic-speech-recognition", MODEL_ID, {
          dtype: "q8",
          local_files_only: true,
          progress_callback: ({ status, file, progress }) => {
            if (status === "progress" && Number.isFinite(progress)) {
              const percent = Math.round(progress);
              setStatus(`Downloading model${file ? ` · ${file}` : ""}`);
              setProgress(percent, `${percent}%`);
            } else if (status === "initiate") {
              setStatus(`Preparing model${file ? ` · ${file}` : ""}`);
              progressTrack.hidden = true;
              progressLabel.textContent = "";
            } else if (status === "done") {
              setStatus("Model file ready");
            }
          },
        });
      })
      .catch((error) => {
        transcriberPromise = undefined;
        throw error;
      });
  }
  return transcriberPromise;
}

async function transcribeAndSendAudio() {
  if (!selectedFile || !audioUrl || isBusy) return;

  const sourceName = selectedFile.name;
  const sourceUrl = audioUrl;
  setBusy(true, "Loading model");
  progressTrack.hidden = true;
  progressLabel.textContent = "";
  setStatus("Loading the speech recognition model. The first download may take a moment.");

  try {
    const transcriber = await loadTranscriber();
    setStatus(`Transcribing ${sourceName}…`);
    const result = await transcriber(sourceUrl, {
      language: languageSelect.value,
      chunk_length_s: 30,
      stride_length_s: 5,
    });

    if (!result || typeof result.text !== "string") {
      throw new Error("The model returned no transcript.");
    }

    const recognizedText = result.text.trim();
    if (!recognizedText) throw new Error("No speech was recognized in this audio.");

    progressTrack.hidden = true;
    progressLabel.textContent = "";
    setStatus("Transcript ready. Sending it to Qwen3…");
    await requestAssistantResponse(recognizedText);
  } catch (error) {
    console.error("Audio chat request failed:", error);
    setStatus(`Could not process audio: ${error instanceof Error ? error.message : String(error)}`, "error");
    progressTrack.hidden = true;
    progressLabel.textContent = "";
  } finally {
    setBusy(false);
  }
}

audioInput.addEventListener("change", () => {
  const [file] = audioInput.files ?? [];
  if (!file) return;

  setAudioFile(file);
  audioInput.value = "";
});

attachAudioButton.addEventListener("click", () => audioInput.click());

recordButton.addEventListener("click", () => {
  if (mediaRecorder?.state === "recording") {
    recordButton.disabled = true;
    recordButtonLabel.textContent = "Finishing recording…";
    recordButton.setAttribute("aria-label", "Finishing recording");
    recordButton.title = "Finishing recording";
    setStatus("Finishing recording…");
    mediaRecorder.stop();
    return;
  }

  startRecording();
});

transcribeButton.addEventListener("click", transcribeAndSendAudio);

chatInput.addEventListener("input", () => {
  sendButton.disabled = isBusy || chatInput.value.trim().length === 0;
});

chatInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendChatMessage(chatInput.value);
  }
});

sendButton.addEventListener("click", () => sendChatMessage(chatInput.value));

window.addEventListener("pagehide", () => {
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  for (const url of speechUrls) URL.revokeObjectURL(url);
  ttsWorker?.terminate();
  stopRecordingStream();
});
