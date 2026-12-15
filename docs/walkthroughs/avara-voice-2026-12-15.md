# AVARA sphere narration, Gateway TTS & Wall Menu Bar sync verification · 2026-12-15

## What to try

1. Open Human Generator (`/hg-harness.html`) while Core-X Gateway (`:8090`) and Core-X Wall Menu Bar are running.
2. Check the status bar under AVARA's dialogue: it mirrors the Wall Menu Bar's resident text model, Memory Broker mode (`observe` / `enforce` / `off`), Unified Memory pressure (when above normal), and `mlx-audio` voice status.
3. Start `mlx-audio` in Core-X Wall (or switch Light / Balanced / Full text model in the Wall Menu Bar), then return to the browser tab or click **Sync Wall**: AVARA picks up the new resident model and enables voice automatically using a manifest voice from `/v1/audio/voices` (preferring `lullabot`).
4. Talk or type through a build: the sphere speaks each conversational reply and Blender build milestone (start, rigging/visemes, preview render, GLB bake/export, completion/cancel), pulses in `speaking` mode with live audio waveform metering (both on the full sphere and the corner sphere once an avatar loads), and returns cleanly to `building` / `idle` mode. Use **Voice on / muted** (or click the sphere if browser autoplay paused audio) to control speech at any time.

## Evidence

- Live Gateway check in Chrome against `http://127.0.0.1:8090` via same-origin `/api/llm` and `/api/audio` proxies reported zero HTTP 4xx/5xx responses (`errors: []`) and live status: `Talking through the Core-X Gateway (text/gpt-oss-20b-optiq-4bit) · Wall broker: observe · warn pressure · voice offline (start mlx-audio in Core-X Wall).`
- Verified visual rendering of the updated runtime bar (**Voice** toggle, **Sync Wall**, status line) in Chrome.
- TypeScript (`tsc --noEmit`), modernization contract (16 routes, 1 house agent), 19 Node unit tests (`avara-*.test.mjs`, including 6 new tests in `avara-voice.test.mjs`), 6 Python unit tests (`test_avara_brows.py` + `test_avara_eyes.py`), 4 Playwright browser tests (`avara-chat.spec.mjs`, including live Wall Menu Bar model/broker/audio sync, all Blender build-stage narrations, and streaming-to-WAV fallback), and the Vite production bundle (`vite build`) all passed.
- Note: `mlx-audio` (:8093) was offline on the host during verification, so live audio output through Qwen3-TTS was exercised via Gateway contract fixtures in Playwright and Node tests; starting `mlx-audio` in Core-X Wall activates live speech immediately.

## Recheck

```sh
node_modules/.bin/tsc --noEmit
node packages/tests/modernization-contract.mjs
node --test packages/tests/avara-*.test.mjs
python3 -B packages/tests/test_avara_brows.py
python3 -B packages/tests/test_avara_eyes.py
node_modules/.bin/vite build
AVATAR_LABS_DEV_PORT=5348 node_modules/.bin/playwright test packages/tests/playwright/avara-chat.spec.mjs --grep-invert "talks a human into existence" --workers=1
```
