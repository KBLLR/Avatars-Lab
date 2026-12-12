# Human Generator to TalkingHead

Run from the isolated Avatar Labs checkout.

```sh
scripts/avatars/hg_generate.zsh --gender female --count 2
npm run dev:ui -- --host 127.0.0.1 --port 55195 --strictPort
```

The Blender command prints a private batch directory under `var/hg-out/`. Use repeated `--preset` arguments to choose specific installed HG preset IDs. Blender starts with factory settings and enables only HumGen3D for the run. The wrapper uses a temporary Blender preferences directory.

Open Human Generator from the harness selector, then select the batch's GLBs and `batch.json`. **Validate and play batch** checks the selected GLBs and plays the bundled speech sample in TalkingHead via HeadAudio. **Save report** exports the per-avatar structural and playback results. A failed structural check does not prevent an exported GLB from being previewed.

The generator uses the HG Mixamo preset, strips the prefix for TalkingHead joint lookup, and reports missing skin joints, missing ARKit shapes, and missing, zero-delta or duplicate Oculus visemes. HG ships its tongue shapes as `tongue_out`, `tongue_up`, `tongue_down`, `tongue_left` and `tongue_right` on the lower-teeth mesh (`HG_TeethLower`). They are not ARKit-named, so the generator renames `tongue_out` to `tongueOut` on the throwaway Blender scene before the export. TalkingHead drives morph targets by name across every mesh, so `tongueOut` stays on the teeth mesh and `viseme_TH` is built per mesh: jaw on the body, tongue on the teeth. The ARKit recipes approximate the mouth shapes and still require artistic review. HG can export without baking for structural checks. Use `--bake-textures` to request HG texture baking for a visual pass.

The playback gate requires the speech sample to drive every viseme listed in `expectedSpeakingVisemes` in `scripts/avatars/hg-contract.json`. That golden set was recorded on 2026-12-12 from the bundled `fixtures/audio/hello.wav`, and extra visemes are allowed. The generated-batch Playwright test fails when `HG_TEST_BATCH` is unset. Set `HG_TEST_ALLOW_SKIP=1` to skip on purpose.

Keep HG outputs local. The output folder is ignored by Git and denied by the Vite filesystem policy. The harness reads selected files directly and makes no model request.
