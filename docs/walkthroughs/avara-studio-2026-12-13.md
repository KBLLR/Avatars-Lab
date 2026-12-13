# AVARA human editor · 13 December 2026

Open Human Generator and choose a saved human with a valid recipe, or start with AVARA's guided questions.

- **Library** filters the installed options by the current recipe. The pose and expression tiles enlarge for reference. The animated GLB keeps its rig.
- **Live preview** offers linked or independent face controls. Set a slider to zero or release all expressions before testing lip sync. Material brightness, tint and roughness are temporary look previews.
- **Iris** previews an approximate tint on the standard HG EyesInner layout. The builder applies the recipe colour in HG. The slider preview and a lit render can differ.
- **Next build** edits the calibrated face and body settings, age, height, finish, hair, makeup and garment channels. Colour sockets vary by garment.
- **Name with AVARA** proposes names from the local Core-X character-naming vocabulary. It checks the loaded gallery and the skill's protected names. Manual naming still works without the skill.
- **Rebuild as new** submits a separate recipe, reserves a new private folder, and records the source ID in the new report. Discard edits reloads the original. Existing builds are never edited in place.

## Local verification

TypeScript and eight AVARA tests passed. The opt-in Chrome test passed with an isolated private HG build. It blocks other services and stops the rebuild request before Blender. The local validator accepted the captured recipe. The source GLB and metadata remained byte-identical. All 405 installed thumbnails returned JPEGs with private, no-store caching. Cross-origin access returned HTTP 403.

Use the house's normal Core-X layout, or set AVARA_NAMING_SKILL to the existing character-naming skill directory and AVARA_PYTHON to a Python with jsonschema in an isolated worktree. Run the existing Vite server on loopback. With AVATAR_LABS_DEV_PORT set to that server's port, run the following checks.

```sh
npm run typecheck
node --test packages/tests/avara-*.test.mjs
AVARA_PRIVATE_QA=1 node_modules/.bin/playwright test packages/tests/playwright/avara-studio.spec.mjs --config playwright.config.mjs --workers=1 --output var/hg-out/qa-output
```

A fresh Blender bake and visual comparison of the new export remain unverified due to elevated memory pressure. Verify the parent ID, new GLB, colour and original file checksums after that run. No model or Warehouse operation is required for the editor tests.
