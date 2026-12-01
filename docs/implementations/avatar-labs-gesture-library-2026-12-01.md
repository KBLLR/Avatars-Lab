# Gesture Library refresh — 2026-12-01

The existing workbench used inline styling, click-only disclosure controls and a dance-library fallback that could show obsolete animation paths. The current launcher serves available FBX files through `/performance-assets/catalog.json`. The catalog draws from the Rigging Portal and Project Anja trees. Avatar GLBs come from the hydrated Avatar Labs manifest and local cache.

1. Reuse the Core-X case shell, navigation rail, dashed portrait inspector and native disclosures. Keep TalkingHead on WebGL2 and expose portrait and full-body framing.
2. Populate the motion picker from the served catalog. Present only local RPM and Mixamo clips compatible with the selected avatar's body metadata. Show an explicit unavailable state when the catalog is empty or offline.
3. Keep the existing browser-local gesture library format and storage key. Give expression presets text labels and preserve their saved keys. Reject malformed imports before replacing the current library.
4. Verify asset playback, keyboard controls, local persistence and viewport containment in an isolated preview with the existing asset directories. This case uses local media and needs no Gateway inference or model switching.
