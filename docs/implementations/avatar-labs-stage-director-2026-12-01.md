# Stage Director upgrade — 2026-12-01

Use the existing Stage Director and TalkingHead renderer. The starting case used inline legacy styles and could default analysis to configured GPT-OSS when a resident was unavailable. The managed Gateway's health reported Qwen resident. The guarded `/v1/responses/resident` contract exists in the isolated resident-text-models pilot and is absent from the managed checkout's route table.

1. Adopt the Core-X case header and navigation rail, full-bleed WebGL2 canvas, bounded inspector, and floating transport. Reuse the current performance, camera, lighting, and Warehouse controls.
2. Add editable transcripts and an operator-initiated local rehearsal using the existing plan builder. Keep plan review and approval as distinct steps. Clear stale plans when audio or transcript changes and release playback controls on stop or completion.
3. For director analysis, use the same-origin Gateway proxy. Read the resident identity from `/health`; use the pilot's resident-only route and require its guard and model headers on every attempt. Reject changed residency, truncated streams, and partial specialist output while preserving any previous approved plan.
4. Verify local audio in Chrome, then exercise the guarded analysis contract and failure states with Gateway fixtures. Keep existing model lanes, lifecycle, Warehouse contents, and the managed deployment outside the work.
