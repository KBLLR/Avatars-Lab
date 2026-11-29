# Core-X Head and SAiD Face design adoption

29 November 2026 · Avatar Labs `16e9b09`

1. Review the Core-X Head refresh changes. The delivery branch starts from the current main with #25 merged, preserving the functional changes and adapting the existing test. Replace the proposed legacy rail with the registry-backed rail from the merged Audio2Face work.
2. Reuse the KBLLR shell and inspector and the VECTRA portrait stage. Extract the Audio2Face stage and inspector primitives so all three portrait workbenches use the same spacing, inputs, controls, status, and metrics.
3. Check keyboard navigation, viewport containment, renderer reporting, and head switching. Run existing focused regressions. Verify live local TTS in Core-X Head and live SAiD playback on Rosalia in WebGPU. Preserve GPT-OSS residency and the separate Claire route.

[Avatar Labs #25](https://github.com/KBLLR/Avatars-Lab/pull/25) · [Design system pin](https://github.com/KBLLR/core-x-design-system/tree/b4e805d1662f107a9b9a58d7288a9fe3e5bf5a7f)
