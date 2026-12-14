# AVARA realistic eyes and eyelashes verification · 2026-12-14

## What to try

Open a newly built human in Human Generator and switch to **Head** view (or **Edit → Eyes**). Inspect the glossy cornea reflection, limbal darkening and skinned eyelashes across blinks and winks (via **Live → Eyes & brows → Eye blink**), then drag **Eyelash opacity** to soften or hide the lashes in preview without affecting brows or scalp hair. Switch to a pre-lash human with an editable recipe and confirm **Add lashes on rebuild** appears and unlocks **Rebuild as new** while keeping the original build intact.

## Evidence

- Two fresh serial Blender 5.0 / HumGen3D exports (`avara-20261214-203001` female and `avara-20261214-203502` male) exported skinned `HG_Haircap_Eyelashes` meshes, passed skeleton, 52 ARKit, 15 distinct nonzero visemes, `thTongue`, and moving `eyeBlinkLeft` / `eyeBlinkRight` / `eyesClosed` eyelash checks, and restored `KHR_materials_specular` (0.32) and `KHR_materials_clearcoat` (0.7 / 0.17) on `Armature_EyesInner`.
- Verified open, half-blink, closed, wink and side-angle close-ups in Chrome: convex cornea refitting produces clean studio catchlights over live-tinted irises without distorting gaze, and `followLids` pivots upper lash tips downward cleanly through blinks while keeping lower lashes anchored.
- Verified the **Edit → Eyes** panel visually in Chrome on both fresh lash builds (`Eyelash opacity / Live` slider) and legacy recipe builds (`Add lashes on rebuild` checkbox).
- TypeScript (`tsc --noEmit`), modernization contract (16 routes, 1 house agent), 13 Node unit tests (`avara-*.test.mjs`, including 3 new eye/lash tests), 6 Python unit tests (`test_avara_brows.py` + `test_avara_eyes.py`), 3 opt-in Playwright tests (`avara-studio.spec.mjs`), and the Vite production bundle (`vite build`) all passed.
- Verified SHA-256 checksums of both original pre-lash GLBs in the shared checkout (`avara-20261213-014844` and `avara-20261213-042816`) remain unchanged.

## Recheck

Use an isolated local preview containing both a fresh lash build and a pre-lash recipe build. Keep all generated output inside the ignored private directory.

```sh
node_modules/.bin/tsc --noEmit
node packages/tests/modernization-contract.mjs
node --test packages/tests/avara-*.test.mjs
python3 -B packages/tests/test_avara_brows.py
python3 -B packages/tests/test_avara_eyes.py
node_modules/.bin/vite build
AVARA_PRIVATE_QA=1 AVATAR_LABS_DEV_PORT=5347 node_modules/.bin/playwright test packages/tests/playwright/avara-studio.spec.mjs --workers=1 --output /private/tmp/avara-eyes-qa
```
