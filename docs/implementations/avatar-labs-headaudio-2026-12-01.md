# HeadAudio Diagnostics refresh

- Give the existing diagnostics route the Core-X case shell, speech sample action, and evidence inspector.
- Link the diagnostic from Gemma Speech without adding a separate launcher case.
- Use the existing browser AudioWorklet, its bundled analysis model, and the checked-in WAV. Begin only when the operator runs the sample.
- Clear prior counts, close each AudioContext, and allow another run. Show measured event and key counts with the sample duration.
- Verify navigation and an actual browser run without calling Gateway inference.
