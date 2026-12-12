# AVARA phase 2 walkthrough

See the Humans on Demand README for the local workflow. Briefly, draft a person, confirm the spec, and start a build. Cancel from the build progress panel if needed. Open a previous person in Created humans to restore the spec. Clone spec creates a fresh draft. Rebuilding does not replace the earlier asset.

The candidate tests use an isolated Vite server and route fixtures for the Gateway and Warehouse. The cancellation test starts and stops a disposable child. The private prior HG batch verifies TalkingHead compatibility without running a new baked build. A fresh baked build, local Warehouse write, and real microphone/TTS rehearsal require separate runtime verification.
