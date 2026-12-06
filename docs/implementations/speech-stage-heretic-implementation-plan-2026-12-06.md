# Optional Speech Stage Heretic lane

- Add a dialogue model choice for generation and continuous conversation. Keep Core-X resident as the default.
- Enable Heretic only when a separate loopback Gateway reports the exact pinned model as loaded. Require the exact model ID in the resident-only admission headers and completed response.
- Reuse the Core-X Gateway and MLX LLM worker in an opt-in preview. The temporary model registry and route file belong to that preview. Keep audio on the managed Gateway.
- Verify model mismatch, route failure without fallback, and Rick and Dan playing generated replies through streaming Qwen TTS.
