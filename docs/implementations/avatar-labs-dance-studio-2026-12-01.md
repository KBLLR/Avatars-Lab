# Dance Studio refresh — 2026-12-01

The existing workbench offered a demo entry with a missing file and a placeholder FBX-import button. It had independent timeline and animation timers. The current `/performance-assets/catalog.json` is served from the Rigging Portal and Project Anja asset trees.

1. Reuse the Core-X case shell, portrait workbench, transport and square inspector controls. Use keyboard-operable tabs and a single timeline playhead.
2. Reuse the shared dance catalog loader in a Dance Studio mode. Show compatible local RPM and Mixamo clips for the selected avatar. Keep saved clip IDs and report unavailable assets explicitly. Keep the existing browser storage key and JSON export format.
3. Keep the existing choreography generator and drive playback and the playhead from the same clock. Respect authored start offsets, per-step speed, transport speed and looping. Serialize TalkingHead asset loads so a stopped request cannot take over a newer playback.
4. Check the real WebGL2 renderer with existing local media, validate the fixture failure paths and keep managed services outside the work.
