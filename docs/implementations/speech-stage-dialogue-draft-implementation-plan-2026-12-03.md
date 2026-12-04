# Speech Stage dialogue drafting

- Add an optional topic and a Generate Dialogue action to the existing inspector.
- Use the shared resident-only OpenResponses client. Validate four alternating lines before replacing the editable script.
- Keep audio playback explicit and route it through the existing Qwen TTS and HeadAudio path.
- Verify generated speaker order, script preservation on invalid output or missing residency, and the existing playback cancellation behavior.
