# Local Voice Chat

![screenshot](screenshot.png)

A desktop app built with Tauri 2 and vanilla JavaScript. It transcribes audio with Whisper locally, then sends the recognized text to an OpenAI-compatible chat API and displays the response in a conversation.

## Voice chat

- **Chat by typing:** Enter a message and press Enter or **Send**. Use Shift+Enter to add a line break.
- **Chat by speaking:** Record with the microphone to automatically transcribe and send when you stop recording, or attach an audio file, select the spoken language, then choose **Transcribe & send**. Whisper transcribes the audio on-device and sends the recognized text as your chat message.
- **Choose the chat API:** Configure the API address, port, and model name in the app. Defaults are `http://127.0.0.1`, `8080`, and `qwen3-1.7b`. The address is the scheme and host; set the port in its separate field.
- **Use another model:** The app sends requests to `POST /v1/chat/completions` using the configured model name and conversation history, with streaming disabled. Use the model ID accepted by your server; for example, set `lfm3` if that is the ID exposed by your LFM3 API. A compatible server's `GET /v1/models` endpoint can show its available model IDs.
- **Hear replies:** Assistant responses are automatically synthesized with Kokoro. Select an American or British English voice. If the app or operating system blocks automatic playback, use the audio player displayed under the reply.

The app uses `Xenova/whisper-tiny` for speech recognition and `kokoro-js` with the ONNX conversion of [hexgrad/Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) for speech generation. Whisper transcription and Kokoro synthesis run locally. Audio files and microphone recordings are not uploaded; recognized text and chat history are sent to the configured chat API.

Tauri builds bundle the quantized Whisper model (about 45 MB), Kokoro's quantized ONNX model (about 92 MB), all selectable Kokoro voices (about 5.5 MB), Transformers.js, Kokoro.js, and ONNX Runtime Web files. The chat app performs transcription and speech synthesis locally without downloading model assets at runtime.

## Development

Requirements:

- Node.js 22 or later
- pnpm
- Rust and the platform prerequisites for [Tauri 2](https://v2.tauri.app/start/prerequisites/)

Install JavaScript dependencies and start the desktop app:

```bash
pnpm install
pnpm tauri dev
```

Create a production build:

```bash
pnpm tauri build
```

The frontend is plain JavaScript modules; there is no webpack or other frontend bundler. An import map in `src/index.html` resolves ONNX Runtime modules used by Transformers.js. Kokoro inference runs in a Web Worker so model generation does not block the chat interface. The reply status displays synthesis time.

Before `tauri dev` or `tauri build`, the configured hook runs `scripts/download-whisper-model.mjs`. It downloads Whisper and Kokoro model files from pinned Hugging Face revisions into `src/models/` and copies the Transformers.js, Kokoro.js, and ONNX Runtime bundles from their pinned npm dependencies into `src/vendor/`. Existing model files are reused when their sizes match the expected values. These generated directories are included in the Tauri frontend bundle and ignored by Git. Initial setup requires an internet connection to download the model assets; subsequent builds reuse them.

## Notes

- Microphone recording requires microphone permission in the app or operating system.
- A compatible chat API must be running at the configured address and port, with the selected model ID available.
- To pass command-line arguments to the development app: `pnpm tauri dev -- -- <arguments>`.
- To inspect runtime errors, open the WebView developer tools from the app window.

On Fedora, the following Tauri system packages may be needed:

```bash
sudo dnf install libsoup3-devel javascriptcoregtk4.1-devel webkit2gtk4.1-devel
```
