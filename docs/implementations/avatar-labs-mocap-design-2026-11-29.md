# MoCap Lab Core-X design implementation plan

29 November 2026 · Avatar Labs base `c991224` · Core-X design tokens `b4e805d1662f107a9b9a58d7288a9fe3e5bf5a7f`

- Reuse the Core-X case rail, header, inspector fields, buttons, and VECTRA stage. Keep the Portal gallery inside MoCap Lab and keep source footage, target preview, and transport visible.
- Use the existing Portal roster and proxy. For directly bound rigs, show their own runtime manifest and verify the selected clip's bytes and track bindings before playing it on the loaded armature.
- Prefer WebGPU and retain WebGL2. Keep the existing Motion2MixamoRig extraction and publish routes, and report each preview's measured rig data and current service state.
- Verify the normal gallery-to-case path on live Portal assets. Test playback, scrubbing, containment, keyboard focus, and checksum failure.
