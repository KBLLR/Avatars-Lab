# Speech Stage dialogue steering plan

- Give the current speaker and listener explicit roles in each resident-only request. Ask for a concrete contribution tied to the topic and preceding reply.
- Check spoken lines for role errors, excessive length and recent repetition before forwarding them to TTS. Allow one rewrite. End the run if the model still cannot produce a usable line.
- Add an operator idea field to the existing transport. Pass the idea to the next text request while leaving the current turn intact.
- End after one valid closing line. Accept a model closing marker, a recognizable farewell, or a request to wrap up from the operator. Keep Stop available for immediate cancellation.
- Verify role continuity, idea delivery, automatic and requested endings, and streaming playback using browser fixtures. Exercise Rick and Dan with resident Qwen and Qwen TTS if memory pressure is normal.
