# MoCap Lab Core-X design walkthrough

29 November 2026 · Avatar Labs base `c991224`

Open **MoCap Lab**, then **Open Rigged Character Gallery** in the header. Filter to **Rigging Portal Armatures**, select **monster buddy**, and choose **Use in Mocap Lab**. Select **Dance Loop** from **Portal motion** and press **Play**. Portal motions have their own playback clock. The source footage remains available for extraction and independent preview.

## Verified

- Chromium initialized Three.js with its actual WebGPU backend. The real Portal route delivered the rig, its character-specific manifest, and the selected retargeted GLB. The stage reported one skinned mesh and 52 bones. The manifest listed 85 directly bound motion artifacts. Dance Loop ran for 1.03 seconds with 53 animation tracks. The clip matched the manifest's SHA-256.
- Browser QA confirmed changing canvas pixels, pause, seek, reset, and natural completion with looping disabled. The source video clock stayed independent.
- All three QA viewports were contained at 1440×950, 1240×620, and 390×844. Local fonts loaded. The skip link focused the workbench. Escape returned focus from the Rigging Vault. Adherence lint and the focused Playwright tests passed. A browser fixture checks rejection of a mismatched digest and playback of the valid clip in WebGL2.
- The shared checkout, review media, and local environment checksums matched. Browser verification used a disposable profile. GPT-OSS stayed loaded. Manifest integrity passed. The root handoff check reported existing dirty work outside the candidate.

## Scope

Motion2MixamoRig was offline during the test. The clip was produced by the existing Portal pipeline and replayed from its saved artifact. New motion extraction and publishing were not exercised. The picker handles clips bound directly to the selected rig. Cross-character ActionForge aliases still use the Portal's own retargeting path.
