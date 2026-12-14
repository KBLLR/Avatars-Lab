# AVARA realistic eyes and eyelashes · 2026-12-14

1. Convert Human Generator's eyelash system into skinned haircards (`HG_Haircap_Eyelashes`) during export and reject presets missing eyelashes rather than silently skipping them.
2. Expand `_L`/`_R` eye, brow and cheek-squint shape-key suffixes on haircard strips to ARKit `Left`/`Right` names before building `eyesClosed`, and enforce moving `eyeBlinkLeft`, `eyeBlinkRight` and `eyesClosed` targets on the skinned lash mesh in `inspect_glb`.
3. Restore `KHR_materials_specular` and `KHR_materials_clearcoat` on baked `*_EyesInner` materials in the GLB post-pass, and refit convex cornea normals, limbal/sclera shading and upper-lash blink tip pivot in TalkingHead (`finishHumanEyes`) while preserving live iris colour control.
4. Expose a live **Eyelash opacity** slider under **Edit → Eyes** isolated from the shared haircap material for builds with lashes, and an **Add lashes on rebuild** checkbox for older recipe-backed humans so **Rebuild as new** preserves the original build.
5. Verify real male and female Blender 5.0 / HumGen3D exports across open, half-blink, closed, wink and side views, verify legacy GLB hashes remain intact, and cover export, runtime shading/morphs and UI custody flows with Python, Node and Playwright tests.
