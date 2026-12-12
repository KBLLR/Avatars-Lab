# Human Generator harness results · 12 December 2026 (rerun after the tongueOut fix)

Branch `feat/avatar-labs-hg-harness` on `2e9210b`. Blender 5.0.1, HumGen3D 4.0.38, HG_Export installed, 41 female presets. Private batch: `var/hg-out/batch-axtSN6` (not tracked; GLBs must not be shared).

| Avatar | GLB sha256 | Skeleton | ARKit | Oculus | TalkingHead sample | Overall |
|---|---|---|---|---|---|---|
| female-asian-1-dc8f57fc | 48bb9e9c05f83173… | 54/54 Mixamo bones | 52/52 | 15/15 distinct, non-zero | Pass · 11 visemes | Pass |
| female-asian-2-531a22e8 | 793dff66783ae692… | 54/54 Mixamo bones | 52/52 | 15/15 distinct, non-zero | Pass · 10 visemes | Pass |

## What changed since the first run

- HG does ship tongue shapes (`tongue_out`, `tongue_up`, `tongue_down`, `tongue_left`, `tongue_right`). They sit on the lower-teeth mesh `HG_TeethLower` and were not ARKit-named, so the first run reported 51/52. The generator now renames `tongue_out` to `tongueOut` on the throwaway scene. `tongueOut` lives on `HG_TeethLower`.
- `viseme_TH` is built on both meshes: jaw on `HG_Body`, tongue on `HG_TeethLower`. TalkingHead matches morphs by name across meshes.
- The playback gate now requires the 10 visemes in `expectedSpeakingVisemes` (golden set from `fixtures/audio/hello.wav`). The generated-batch test fails when `HG_TEST_BATCH` is unset.
- Structural checks now also require 15 distinct viseme shapes and a moving tongue component on `viseme_TH`.

## Verified

- GLB parse (glTF JSON, no Blender): 52/52 ARKit, 15 distinct visemes, 54/54 bones, `viseme_TH` on both meshes.
- `tsc --noEmit`, `node packages/tests/modernization-contract.mjs` and `vite build` pass. The build output holds no HG GLB.
- Vite dev server on 127.0.0.1: the GLB route and the `/@fs` route both return HTTP 403.
- Both HG Playwright tests pass with `HG_TEST_BATCH` set. The generated-batch test fails without it and fails against the old 51/52 batch.

## Not verified

- Visual lip-sync quality and baked textures (exports were not baked).
- Male presets and presets beyond the first two.
- Which extra visemes appear (`viseme_TH` showed for one avatar only) is not gated.

## Texture bake (--bake-textures)

Tested on elder-woman, about 1 minute: export pass, GLB 70 MB instead of 110 MB, skin base colour 2048 px and non-empty (mean RGB about 101/78/64), and the harness Playwright gate passes on the baked batch. The Bystedts baker was not needed. Only one human was tested.
