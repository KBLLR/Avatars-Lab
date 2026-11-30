# Gemma Speech and Multimodal Chat refresh

- Reuse the Avatar Labs Core-X shell, case rail, portrait workbench, and standard inspector controls. Keep the existing TalkingHead WebGL renderer in both cases.
- Use the configured Core-X Gateway for speech, model discovery, and conversation. Keep Gemma Speech focused on comparing Qwen PCM streaming with full-WAV playback. Populate Multimodal Chat model choices from the Gateway catalog and use the resident LLM as the initial selection when there is no saved choice.
- Drive session availability from Gateway lane status. Keep text available during audio outages. Offer Qwen, Kokoro, and Chatterbox through one speech model control, alongside compatible voices. Preserve the existing Chatterbox reference workflow.
- Verify shell containment, real avatar rendering, typed turns, push-to-talk, speech payloads, and audio-offline behavior. Use request fixtures for inference checks when memory pressure is elevated.
