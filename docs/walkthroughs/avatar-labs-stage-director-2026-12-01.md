# Stage Director walkthrough — 2026-12-01

Open Stage Director and attach audio. For instrumental staging, select **Create local rehearsal**. For spoken audio, enter or edit a transcript or use the existing Gateway transcription action. Edits invalidate the prior staging plan and estimated timings are labelled. Inspect the plan, approve it, then use **Perform**. Playback finishes ready to repeat and **Stop** interrupts it.

**Analyze with resident model** reads the Gateway's current text resident and requires the resident-only route. Each successful response must attest the same resident. Voice briefings are opt-in. If the route is unavailable, the resident changes, a specialist fails, or the stream ends early, the inspector keeps the previous plan and approval. The separate local rehearsal remains available.

Verification used an isolated Vite preview and real TalkingHead WebGL2, with synthetic instrumental audio and Gateway fixtures for analysis. Typecheck, modernization contract, Vite build, and 10 focused browser checks passed. The managed Gateway lacks the resident-only pilot route. Live director generation, physical audio output, and Warehouse publishing were outside this verification. Qwen remained resident throughout and no model lifecycle actions were used.
