# Avatar Labs gallery design walkthrough

29 November 2026 · Base `aa68315`

Open Talking Portrait from MuseTalk MLX and Rigged Characters from MoCap Lab. Each gallery uses the shared Core-X rail, highlights its parent, and links back through its breadcrumb. Both use the Core-X token snapshot at `b4e805d1662f107a9b9a58d7288a9fe3e5bf5a7f`.

Talking Portrait shows the driver beside the render, with the control and test renders below where available. The inspector holds the portrait and three rating controls. The original media URLs and rating keys carry forward. Rigged Characters keeps its asset filters, VECTRA preview, clip and skeleton controls, and rig diagnostics. The gallery reports when its optional Rigging Portal source is offline.

## Verification

- `npm run verify`, the gallery orientation and Portal contract tests, scoped lint, and all three launcher Playwright tests passed.
- Chromium played both videos for each of the 25 catalog entries and played all five control/test comparisons. Legacy-format test scores were restored, changed, and persisted across reloads in an isolated browser. The user's browser profile was untouched.
- Chromium rendered Adam's 73-bone rig, showed its skeleton and wireframe, and preserved focus on keyboard selection. Chloe's embedded clip changed the WebGL2 output during playback. Rosalia's head loaded with 51 morph targets. Live Rigging Portal previews remain unverified because the service was offline.
- Both galleries fit 1440×950, 1240×620, and 390×844 viewports. The local fonts loaded and keyboard skip links reached the main content.
- The 50 review videos, their manifest, and the shared `.env.local` matched their original hashes. GPT-OSS was still loaded after browser testing.
