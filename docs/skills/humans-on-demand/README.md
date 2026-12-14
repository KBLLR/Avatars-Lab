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
