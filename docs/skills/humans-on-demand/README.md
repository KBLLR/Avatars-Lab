# Humans on Demand: data and builder

The skill instructions live in Core-X: `core-x/skills/humans-on-demand/SKILL.md` (with `manifest.json`). This folder holds the data the skill and the builder read, so there is a single copy:

- `human-spec.schema.json`: the human-spec contract (specVersion 1.0). Regenerate with `scripts/avatars/hg_make_spec_schema.py`.
- `vocabulary.json`: phrases mapped to real Human Generator keys. Check with `scripts/avatars/hg_check_vocabulary.py`.
- `examples/`: `elder-woman.json`, `tall-bearded-man.json`.

Builder: `scripts/avatars/hg_build_from_spec.py`. Human Generator exports are private; they stay in `var/hg-out/` (gitignored).

## Phase 2 local workflow

AVARA can repair a malformed model turn once before switching to the guided vocabulary. Open a gallery human to refine its spec or use **Clone spec** for an independent draft. Talk supports hold-to-record and release-to-send, with a tap-to-toggle option and a Cancel recording control. Starting another turn interrupts speech.

Builds poll the local dev endpoint for Blender stages. The ETA is unavailable until a successful build has been timed in the same server session. Cancelling terminates the owned child; incomplete artifacts stay private. Each new successful build writes a `human.json` receipt governed by `human-build.schema.json`.

A private Warehouse save carries that receipt as `capabilities.human_build`. For cross-harness use, materialize the receipt as `human.json` and the matching GLB in `AVATAR_LABS_ASSET_ROOT/humans-on-demand/<build-id>/` through the existing local asset workflow. Run `npm run assets:hydrate` with that root and start the local Vite server with the same root. Hydration verifies the digest and appends entries. The binary stays outside the public directory and only the loopback dev server resolves its avatar URL. Legacy Warehouse records remain readable in AVARA's gallery.

## Wardrobe and eyebrows

In a built human’s canvas, hover a feature or use **Edit** and choose a region. The same catalogue drives the side inspector and floating thumbnails. Shirts and trousers select a complete outfit. Shoes, hair and facial hair have separate choices. Use **Rebuild as new** to apply recipe changes.

The live strand sketch uses the HG EyesInner bounds to locate the brows on the moving skin. **Restore original brows** removes it. To change the actual GLB, choose an HG brow set and adjust colour under **Next build → Eyebrows**. A set must exist on the selected preset. The export should include the skinned brow cap even for a bald human.

**Print studio** accepts a local PNG, JPEG or WebP up to 8 MB. Use transparent PNG for a single logo. Select the garment and adjust placement or switch to **Tile fabric**. Printed artwork stays in this browser on this origin and this version when saved. Save again after removing a print. Builds, private Warehouse receipts and exports omit browser prints.

The optional OINK button uses a pinned local wordmark from the adjacent MonsteraKit design system. Set AVARA_OINK_LOGO to the same reviewed SVG in an isolated worktree. Only the exact SHA-256 accepted by scripts/avatars/avara-builder.mjs is served through the local development endpoint. No project artwork belongs in public assets.

## Realistic eyes and eyelashes

New exports convert Human Generator's eyelash system to skinned haircards (`HG_Haircap_Eyelashes`), expand `_L`/`_R` facial shape keys to ARKit `Left`/`Right` names before building `eyesClosed`, and fail validation unless the lash mesh is skinned with moving `eyeBlinkLeft`, `eyeBlinkRight` and `eyesClosed` targets. The GLB post-pass restores specular and clearcoat reflection on `*_EyesInner` materials that Blender texture baking otherwise zeroes out.

At preview time, `finishHumanEyes` refits a smooth convex cornea normal dome over each recessed iris, adds subtle limbal-ring and sclera shading under the reflective coat so live iris colour changes keep clean catchlights, and pivots upper eyelash tips downward with the lid during blinks. Under **Edit → Eyes**, fresh lash builds expose a live **Eyelash opacity** slider (isolated from the shared scalp/brow haircap material), while older pre-lash humans with an editable recipe expose **Add lashes on rebuild** so **Rebuild as new** creates a lashed copy without altering the original build.

## Sphere voice, Gateway TTS, and Core-X Wall Menu Bar awareness

AVARA's sphere (`src/avara/orb.ts`, `src/avara/speech.ts`, `src/avara/gateway-runtime.ts`) routes all language, TTS, voice-discovery, and STT traffic through the local Core-X Gateway (`:8090` via `/api/llm` and `/api/audio`) and monitors the read-only Gateway runtime state mirrored in the macOS Core-X Wall Menu Bar (`GET /health` and `GET /v1/memory/state`).

- **Wall Menu Bar sync**: AVARA displays the active resident text model, Memory Broker mode (`off` / `observe` / `enforce`), and `mlx-audio` voice status, and refreshes automatically on window focus, tab visibility, periodic background checks, **Sync Wall**, or mid-turn model-switch recovery so Light/Balanced/Full switches in the Wall Menu Bar do not interrupt a session.
- **Reliable Gateway TTS**: resolves a valid voice from `/v1/audio/voices` (preferring `lullabot` rather than sending an unmapped `default` voice to Qwen3-TTS), plays streamed PCM chunks progressively as they arrive from `/v1/audio/speech/stream`, and automatically falls back to `/v1/audio/speech` (WAV) when a non-streaming TTS model is selected or streaming fails.
- **Continuous process narration**: the sphere speaks through conversation turns, Blender build milestones (start, rigging/visemes, preview render, GLB bake/export, cancel/completion), and gallery previews; routes speech upstream of TalkingHead's `audioAnalyzerNode` so both lip-sync and the corner orb waveform stay active; restores `building` mode after mid-build narration; and queues pre-gesture speech cleanly until browser autoplay unlocks via **Enable voice** or clicking the sphere.

## Fluent vibe chat, Random, and Batch groups (2–10)

AVARA now interprets open-ended vibes, moods, stories, or archetypes directly rather than forcing a rigid multi-step option quiz:

- **Vibe-first generation**: the Gateway turn contract accepts `vocabularyIds`, `specPatch`, `randomize`, `batchCount`, and `group` proposals with optional `options` (empty by default). A single natural prompt (e.g. *"moody Berlin gallery curator"* or *"90s Tokyo jazz trio"*) populates a complete, validated human or group immediately and enables building without extra interrogation.
- **Random (`#avara-random`)**: rolls a coherent, schema-valid human (or a full random group when Batch `2–10` is selected) from installed vocabulary entries and calibrated safe ranges with distinct names.
- **Batch groups (`2–10`, `#avara-batch-count`)**: prepares 2 to 10 distinct humans (from vibes, LLM-cast `group` proposals, or random rolls), lists them in a clickable queue (`#avara-batch-roster`) so any member can be tweaked before building, and builds them **serially** (one Blender process at a time) with aggregate progress, per-member status, gallery updates after each completion, sphere narration, and clean cancel support.
