# Dance Studio walkthrough — 2026-12-01

Choose a performer, then preview or add a motion from the local catalog. Use the Choreography tab to name, save, reload or export the timeline. Generate choreography to select compatible clips using the selected style, mood, intensity and target BPM. Playback speed uses the transport control separately. Use the Poses tab to hold a pose from a compatible local idle clip.

The WebGL2 check used Rigging Portal's `dance_mixamo_northern_soul_01.fbx` and Project Anja's `Salsa Dancing.fbx`. The 16-second authored timeline played both clips at 2× and reached its end with one playhead. Both source routes returned HTTP 200. Separate captures recorded changing rendered frames in both clips. Eight focused Chrome checks covered keyboard tabs, responsive layout, restoration, loop restart, stop during FBX loading, and catalog failure. The BPM fixture also verified that a 180 BPM target recorded a 1.5× step rate for a 120 BPM catalog clip. Typecheck, modernization contract, and Vite build passed.

A timeline pointing to a missing asset remains visible and playback reports the missing ID. The current TalkingHead preview supports compatible RPM and Mixamo motion. Normalized humanoid motion is handled by the rigging and MoCap paths. The current transport schedules one skeletal clip at a time.

The candidate is uncommitted in its own worktree. Playback used local assets and did not invoke the Gateway or a model lifecycle action.
