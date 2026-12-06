# Try 4B Heretic in Speech Stage

Start the preview from the Avatar Labs checkout containing this change. The normal Core-X Gateway and MLX Audio worker supply Qwen TTS. The pinned Heretic snapshot and its download receipt must be present on the model SSD.

```sh
npm run assets:hydrate
python3 research/speech-stage/run-heretic-preview.py \
  --model-dir "$HERETIC_SNAPSHOT" \
  --report-dir "$PREVIEW_EVIDENCE" \
  --port 15290
```

Set `HERETIC_SNAPSHOT` to the verified snapshot directory and `PREVIEW_EVIDENCE` to a new local directory for the process logs and scratch configuration. The runner verifies the snapshot, uses the installed Core-X Python environments, and prints the preview URL when its separate Gateway is ready.

Open Speech Stage and select **Qwen 3.5 4B Heretic (isolated)** under **Dialogue model**. Choose the avatars, voices, and topic as usual. **Generate Dialogue** and **Start Conversation** use the selected text model. The selected speech playback mode controls Qwen TTS independently.

**Core-X resident** is the default. Heretic is disabled if the candidate is unavailable when the page loads. Refresh after starting the optional preview. Use Ctrl-C on the runner to close its three processes.

## Verification

The browser fixture verified that Heretic stays disabled for the wrong model, that guarded replies from the wrong worker fail before speech playback, and that drafting uses the selected lane. The build passed.

A live browser run used the separate Heretic worker for all text replies and the managed Gateway for streaming Qwen TTS. Rick and Dan played six turns about intimacy, privacy, and consent. The second turn used the operator's direction to suggest a low-pressure check-in. Median turn gap was 899 ms. The same Qwen 3.5 2B worker stayed resident on the main Gateway throughout. Memory pressure was normal and swap stayed at zero.
