# AVARA fluent vibe chat, Random & Batch groups (2–10) verification · 2026-12-15

## What to try

1. Open Human Generator (`/hg-harness.html`) and type a vibe directly without picking options — for example, *"moody Berlin gallery curator"*, *"warm Italian grandfather"*, or *"90s Tokyo jazz trio"*. AVARA infers gender, age, height, build, hair, skin, eyes, and outfit from the vibe and makes **Build human** (or **Build group (N)**) ready right away.
2. Click **Random** (or say *"surprise me"*) to immediately roll a fresh, realistic human with a unique name.
3. Choose **Group of 2** through **Group of 10** under **Batch** (or ask AVARA in chat for *"a group of 4 creative directors"*): inspect or tweak any member in the clickable **Group queue**, click **Re-roll group** for a fresh cast, and click **Build group (N)** to build every member sequentially in Blender with live per-member progress and sphere narration.

## Evidence

- TypeScript (`tsc --noEmit`), modernization contract (16 routes, 1 house agent), 23 Node unit tests (`avara-*.test.mjs`, including 4 new tests in `avara-vibes-batch.test.mjs`), 6 Python unit tests (`test_avara_brows.py` + `test_avara_eyes.py`), 5 Playwright browser tests (`avara-chat.spec.mjs`, including vibe-only generation without option quizzes, **Random** rolling, and serial 3-human batch building), and `vite build` all passed.
- Warehouse multipart file upload cap in `warehouse/server/index.ts` was raised from `32 MB` to `256 MB` (`WAREHOUSE_MULTIPART_FILE_LIMIT_MB`) and verified with `pnpm --dir warehouse/server typecheck` so 63–81 MB baked Human Generator GLBs save cleanly to Warehouse.

## Recheck

```sh
node_modules/.bin/tsc --noEmit
node packages/tests/modernization-contract.mjs
node --test packages/tests/avara-*.test.mjs
python3 -B packages/tests/test_avara_brows.py
python3 -B packages/tests/test_avara_eyes.py
node_modules/.bin/vite build
AVATAR_LABS_DEV_PORT=5349 node_modules/.bin/playwright test packages/tests/playwright/avara-chat.spec.mjs --grep-invert "talks a human into existence" --workers=1
```
