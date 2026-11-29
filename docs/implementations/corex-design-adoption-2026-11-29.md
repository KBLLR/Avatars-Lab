# Core-X design adoption for the selector and Audio2Face Lab

29 November 2026

1. Start from Avatar Labs main in an isolated worktree. Audit the selector and Audio2Face Lab against the locked application shell and pin the current design-system projection.
2. Reuse the Rail, Action Card, Panel, Button, Field, StatusDot, and StatTile patterns. Render navigation from the existing case registry. Use KBLLR for the selector and inspector and VECTRA for the live stage.
3. Contain scrolling inside the case directory, rail, and inspector. Stack the stage and inspector in narrow viewports. Keep the gallery routes inside MuseTalk MLX and Mocap Lab.
4. Run design QA on desktop, short desktop, and narrow viewports. Verify keyboard access, focus return, local typefaces, and case navigation. Rerun Rosalia’s full Claire playback through Gateway in WebGPU with GPT-OSS resident.

## Sources

- Core-X Design System revision `b4e805d1662f107a9b9a58d7288a9fe3e5bf5a7f`. The local CSS projection uses `tokens.css` from that revision, with the six unrelated font-face declarations omitted. Original token file SHA-256 `99259d0370735168571ebcb7bbe48ec4c3a169600e33f76e3bccdf4f6b369ccb`. [Pinned CSS](https://github.com/KBLLR/core-x-design-system/blob/b4e805d1662f107a9b9a58d7288a9fe3e5bf5a7f/tokens.css)
- Chakra Petch, Inter, and Fira Code Latin subsets from the three Fontsource packages pinned to `5.3.0`. The font licenses accompany the four WOFF2 files. Fonts load from Avatar Labs without a remote request.
