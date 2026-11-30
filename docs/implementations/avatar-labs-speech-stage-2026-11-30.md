# Speech Stage implementation plan

1. Add an experimental case to the shared Avatar Labs workbench. Reuse Stage Director's duo renderer, HeadAudio, and Gateway voices.
2. Prove four editable turns on two characters. Keep a stable speaker-to-voice assignment, sequence WAV playback without overlap, and cancel the remaining requests and audio on Stop.
3. Measure the first provider-specific integration after an isolated admission test. Begin with Qwen3-ASR via ANE Speech for a bounded recording. Evaluate Audio8-ASR-Infinite int8 separately for incremental English or Chinese captions.
4. Keep ASR and TTS behind Core-X Gateway. Extend the streaming transcription contract only after a real timed replay verifies backpressure, finalization, and memory behavior.
