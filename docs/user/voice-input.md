# Voice input

Dictate into the composer, citation comments, diff/file annotations, PR comments, and desktop browser annotations. Transcripts land in your draft for review—nothing is sent to an agent until you submit.

## Choose where audio goes

- **Web and desktop**: Nothing is recorded or sent until you choose a destination in **Settings → Voice → Transcribe with**:
  - **On this Mac (Apple Speech)** (macOS 26+ desktop): Transcribes locally on your Mac (silence filtering and filler removal unavailable; dictionary applies only with cleanup enabled).
  - **A connected environment**: Sends audio over your authenticated connection to transcribe locally on that host and discards the audio. Never silently fails over to another host.
  - **Cloud providers (OpenAI, Grok Voice Transcribe, OpenRouter)**: Configure an API key (or [secret reference](./secrets.md)) on an environment to forward recordings to that provider. OpenRouter lets each user pick a model from its live STT catalog and requests zero data retention.
- **Mobile (iOS and Android)**: Transcribes on-device by default (iOS 26+ or Android 12+ with compatible Google speech services; first use may download a speech model, then works offline). To transcribe on a paired environment or cloud provider instead, configure **Settings → Voice → Transcribe on**. Keep T3 Code open while dictating on Android.

## Set up a local transcription model

In **Settings → Voice → Transcription**, filter by language, download a model, and select **Use model** (reuses matching files from Handy or the Hugging Face cache, or link an existing file via **Use existing**—Core ML/ONNX/MLX builds aren't supported).

- **Advanced**: Configure GPU/CPU (**Auto** falls back to CPU once on GPU error), idle unload timeout, and **Streaming transcription** (disable if live preview lags).
- **Unload now** in **Advanced** frees the loaded model from memory while the engine is idle. The model stays downloaded and selected and loads again when you next transcribe.

## Dictate and shortcuts

- Press the microphone button or `mod+shift+d` to start/stop (`Esc` discards; max recording length: **5 minutes**).
- Configure tap vs. hold behavior in **Settings → Voice → Dictation shortcut** (**Auto**, **Hold**, or **Toggle**), or remap the chord in [Keybindings](./keybindings.md).
- Pressing **Send** (or Save/Comment/Submit) while recording finishes transcription and submits automatically.

## Voice mode (web and desktop)

Talk with the agent hands-free in one thread. Press the voice mode button (sound-wave icon) beside the microphone to turn it on; press it again to turn it off. It is off by default and resets when you switch threads.

- The microphone opens while the agent is idle. About 1.5 seconds of quiet after you speak sends the message, using your chosen transcription destination.
- When the agent finishes, its reply is read aloud by your system voice (on macOS, the voice in **System Settings → Accessibility → Spoken Content**), or by your own [reading voice command](./voice-reading-command.md) when one is set, skipping code blocks; long replies stop after a few paragraphs. **Settings → Voice → Reading speed** sets how fast. The system voice stays on your device and costs nothing.
- The microphone stays closed while a reply is read, so it never hears the reply. Press the speaker button to skip the rest and talk; starting voice input, typing, or sending also stops the reading.
- If you discard a recording with `Esc`, voice mode waits until you start voice input yourself.

## Read a reply aloud (web and desktop)

- Turn on **Settings → Voice → Read aloud button** to add a speaker button to each reply. While that reply is read, the button stops it.
- **Read last reply aloud** in the command palette, or `mod+alt+s`, reads the open thread's latest reply; press it again to stop.
- Only one thing is read at a time: starting another reading stops the one playing. `Esc` stops whatever is being read, including voice mode's reading, after which voice mode listens for you. When nothing is being read, `Esc` keeps its usual meaning.
- It reads the whole reply, skipping code blocks, with the same reading voice and speed as voice mode.

## Improve recognition and cleanup

- **Language & translation**: Pick a language or **Auto** (plus **Translate to English** where supported).
- **Personal & project dictionaries**: Add custom terms and common misspelling aliases in **Settings → Voice** (device-level) or scoped to a project/environment (up to 100 combined entries; project entries take priority).
- **Silence filtering & filler removal**: Skip silence (on by default) and strip hesitation words.
- **Transcript cleanup** (off by default): Sends the finished transcript and surrounding draft text (never audio) to your [text generation model](./text-generation.md) (or a dedicated **Cleanup model**) to fix punctuation, numbers, and spoken self-corrections (optionally using a custom **Correction cue** like "scratch that"). Press **Skip** during cleanup to insert raw text.

## Microphones and testing

- **Microphone priority**: Rank built-in, wired, Bluetooth, and CarPlay (iOS) devices in **Settings → Voice**—T3 Code uses the first connected device in the list.
- **Test**: Use **Test microphone** (local 10-second loopback, no transcription) to verify input, and **Test model** to preview raw transcription without cleanup.
- Browser recording requires **HTTPS** or `localhost`—for plain-HTTP remote servers, use the desktop app.
