# Performance Engine walkthrough

Open Performance Engine from Avatar Labs. Use the stage, transport, and timeline to compose a show. At narrow widths, open the inspector from the transport. Escape or Close returns focus to the toggle.

Attach a score to start transcription and singer analysis through the local Gateway. Review the speaker assignments before planning. The Performance Director section displays the resident text model. Enter a show brief and choose Create show. Enable Hear briefings to request local TTS while the council plans.

Planning uses a snapshot of the editor. Cancel direction stops the request and queued briefings. An unavailable or changed resident model stops direction. An edit made during planning stays in the project when the result comes back.

## Verification on December 1, 2026

- TypeScript, the modernization contract, and the Vite production build passed. Vite reported large output chunks.
- In-process fixtures exercised loaded and unloaded health, guarded completion, admission mismatch, incomplete responses, a missing route, and preflight cancellation without contacting the Gateway.
- The managed Gateway reported Qwen3.5 2B loaded. Its read-only probe to `/v1/responses/resident` returned 404. Live planning remains unverified.
- Browser and WebGPU regression runs remain pending while macOS reports memory pressure level 2. The browser fixtures cover the responsive inspector, missing route, in-flight edit protection, and the existing timeline and score flows.

The scoped handoff check passed manifest validation and flagged the existing root `model-zoo/models` path. Shared checkout files were preserved.
