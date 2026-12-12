# Vocal-only performance walkthrough

1. In Stage Director, attach a song and select **Vocal WAV**. Use a stem from the same score with silence included. Create and approve a local rehearsal, then press **Perform**.
2. In Performance Engine, attach the score and vocal WAV in the project controls, then press Play. Vocal cues assign the singer. For a project with no such cues, the first actor sings. The actor needs compatible mouth morphs.
3. **Separate vocals** submits the attached score to the existing Audio Lab Demucs job. **Use Audio Lab session** opens the vocals from an existing session. Match the session to the score before opening it. Duration checking catches mismatched lengths but cannot identify unrelated songs of the same length.
4. If separation fails, attach a known-good vocal WAV. Replacing the score clears its vocal attachment. An instrumental score plays without vocal-driven mouth movement.

The initial driver is an amplitude-based jaw animation. It does not derive phoneme shapes or isolate individual singers from a combined stem.

## Verification

- Five Playwright vocal tests passed, including browser playback in both cases on an aligned WAV fixture. Both mouth drivers opened before and after the one-second break and commanded zero through it.
- The Stage Director instrumental rehearsal and Performance Engine WebGL2 room regression checks passed.
- TypeScript, Vite build, modernization contract, and Git whitespace checks passed.
- The live Gateway returned a saved stem session manifest and served a partial vocals WAV through the Avatar Labs proxy. The new-job sequence used fixture responses. No fresh Demucs job or model eviction was performed.
