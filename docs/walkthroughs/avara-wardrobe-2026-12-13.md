# AVARA wardrobe verification · 2026-12-13

## What to try

Open a local build in Human Generator. Hover the shirt, trousers, shoes or hair to see the relevant thumbnails. Try **Face → Eyebrows** for the strand sketch and the HG set. Choose a shirt in Print studio, add OINK or an authorized local image, then change the size or repeat it as fabric. Save, reopen the same version on the same origin and remove the print. Save again to persist removal.

## Evidence

- A serial headless bake with Blender 5.0.1 and Human Generator 4.0.38, using a private recipe with Eyebrows_002, completed after normal pressure was observed. The output included HG_Haircap_Brows and passed skeleton, 52 ARKit, 15 distinct nonzero visemes and thTongue checks. All 14 original spec checks passed. An unmodified copy of the earlier GLB lacked the brows node. The original hashes of three builds still match their receipts.
- Verified the brow cap and live strand sketch in Chrome. Checked OINK on a T-shirt, a repeating print on a sweater and switching humans without carrying prints over. Adjusted the fabric projection after seeing rotated UV islands. Checked hover on the upper thigh, shoes, shirt and hair. Project graphics stay out of public assets and GLBs.
- TypeScript, modernization contract, 10 Node tests, 2 Python tests, 2 opt-in Playwright tests and the Vite bundle passed. The bundle was built without public asset copying or hydration. Vite reported large chunks. Skill vocabulary validation covered 259 entries and 603 phrases without errors.
- The additional pre-application guard and brow style readback were exercised with Python fixtures after the bake. Pressure rose and a second Blender run was deferred. Other HG sets, all outfit combinations, physical touch devices and live Gateway dialogue remain unverified.
- The shared checkout handoff reported passing manifests and a clean scoped house. Existing root edits and the model-zoo directory still block a clean root handoff. No cleanup or service restart was performed.

## Recheck

Use an isolated local preview with one compatible clothed HG human. Keep all generated output inside the ignored private directory.

```sh
node_modules/.bin/tsc --noEmit
node packages/tests/modernization-contract.mjs
node --test packages/tests/avara-*.test.mjs
python3 -B packages/tests/test_avara_brows.py
AVARA_PRIVATE_QA=1 AVATAR_LABS_DEV_PORT=5332 node_modules/.bin/playwright test packages/tests/playwright/avara-studio.spec.mjs --workers=1 --output var/hg-out/qa-output
```
