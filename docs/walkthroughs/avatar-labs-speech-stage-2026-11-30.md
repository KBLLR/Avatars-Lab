# Speech Stage walkthrough

Open **Speech Stage** from the Avatar Labs selector in the pilot checkout.

1. Choose two compatible avatars and assign a Gateway voice to each.
2. Edit the four alternating turns. A blank line is skipped.
3. Use **Play Dialogue** to request a Qwen WAV for each turn. The active avatar receives that line's audio through its own HeadAudio path. A completed line records its voice, decoded duration, and request-to-decode time.
4. Use **Stop** to interrupt the active request or playback and discard the remaining turns.

The first case uses scripted turns. Neural Engine recognition and Audio8 streaming recognition are follow-on modes contingent on isolated provider verification. Both are absent from the current Gateway catalog.

QA used real local GLB rendering and fixture WAVs to check the speaker sequence, cancellation, and viewport containment. The preview also reached the live Gateway voice catalog. The original Avatar Labs checkout stays on the merged release.
