# Core-X Head and SAiD Face design walkthrough

29 November 2026 · Avatar Labs `16e9b09`

Avatar Labs #25 at `97a972d` applied cleanly during the review against `93a317c` and subsequently merged as `16e9b09`. The design changes are based on that merge and retain the renderer reporting, performer roster, and speech and microphone guards. The shared icon rail from #30 supplies navigation. The three files from #25 in the shared checkout were preserved.

Core-X Head, SAiD Face, and Audio2Face Lab use the same portrait workbench stylesheet. The rail, typography, KBLLR inspector, VECTRA stage, and pinned design tokens come from the earlier adoption. Core-X Head keeps the frequently used performer and speech controls visible and puts advanced speech controls and runtime logs in disclosures. SAiD Face reports the motion sample rate alongside its real service results.

## Verification

- The design audit and component review identified reusable patterns before changes. Chrome QA exercised 1440×950, 1240×620, and 390×844 viewports for both pages. It checked viewport containment, loaded local fonts, the current rail item, keyboard skip links, inspector scrolling, and Rigging Vault Escape and focus return.
- WebGPU rendered Rosalia in Core-X Head. Her local default voice was `rosa_lia`. The nod exceeded 0.03 rad and returned below 0.01 rad. A real Gateway speech request returned HTTP 200 and generated viseme events. The inherited PR regression also tested a deliberately delayed head switch and the forced WebGL2 renderer.
- A separate live SAiD request returned HTTP 200 with 321 frames and 32 channels. Rosalia reached playback completion in WebGPU.
- Build, typecheck, and seven focused browser tests passed. Scoped adherence lint flagged the existing HeadAudio `?url` import because it reads the upstream module without Vite’s URL transform. The build and live HeadAudio playback exercised that transform.
- GPT-OSS stayed loaded. Claire and SAiD used their existing separate routes. The shared checkout was preserved. The pre-restart worktree was reconstructed from the recorded edits and revalidated on current main.

[Avatar Labs #25](https://github.com/KBLLR/Avatars-Lab/pull/25)
