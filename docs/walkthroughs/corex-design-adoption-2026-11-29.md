# Core-X design adoption walkthrough

29 November 2026 · Base `8c15a2b`

1. Open the launcher. Use Tab and Enter on the skip link to enter the harness directory. The persistent rail lists the same registered cases. At a short desktop height the directory scrolls within its columns. The newest design applies to the launcher and Audio2Face Lab.
2. Open Audio2Face Lab. Use the motion inspector to select NVIDIA Claire MLX. Choose a WAV and generate motion. Select Play. The local rig requires the existing `AVATAR_LABS_CLAIRE_ROSALIA_GLB` setting.
3. At the end of the clip, check that the tongue releases and the eye pivots resume stage gaze. Switch back to Browser Preview to load the canonical Rosalia asset.
4. Open Rigging Vault and press Escape. Focus returns to its trigger. The Talking Portrait and Rigged Character galleries still open within their respective cases.

## Evidence

- Design audit found legacy UI tokens, a missing rail, and unbounded document layout in the selector. Component review mapped the two surfaces to the current Core-X component patterns. The official design references and model-independent font pins are in the implementation plan.
- Scoped design QA passed at 1440×900, 1240×620, and 390×844 in Chrome. Both documents remained viewport-contained. The local typefaces loaded. The test exercised skip-link focus, vault focus return, square dashed content, and scroll reachability. Screenshot review used the repository’s current component references.
- Oxlint reported zero warnings and errors for the four changed application modules. The audit preset’s `x-omelette` metadata was removed from the temporary config for Oxlint parsing. Avatar Labs verification and the six focused Playwright tests passed. The build retained its existing large-chunk warning.
- A real Gateway request returned 161 Claire frames for a 5.36-second WAV. The WebGPU trace sampled all ten tongue influences and both eye pivots changing, followed by zero tongue weights and normal eye gaze at natural completion. Switching sources returned the canonical asset digest. An earlier Gateway attempt timed out. Successful playback used the existing local services and the same speech resampled to 16 kHz.
- GPT-OSS remained loaded. The separate SAiD case passed its regression with a test response. Manifest validation passed. The shared-root handoff check reported existing dirty work in scope.
