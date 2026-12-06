# Speech Stage streaming and design

1. Open Speech Stage in Avatar Labs. Use **Cast and Voices** to select each character and voice or randomize the cast.
2. Enter a topic and start a conversation, or use **Scripted Dialogue** for a repeatable four-turn rehearsal. **Stop** stays in view while the cast, script, and evidence scroll independently.
3. The cast labels show Speaking or Listening during the active turn. The listener maintains mutual gaze and can give a small brow lift or nod. Reduced-motion mode skips those additional gestures.
4. **Speech playback** defaults to **Streaming**. Replay the same script and voices with **Buffered WAV** to compare the median turn gap in **Run Evidence**.

The gap uses browser audio timestamps between the previous turn's final output frame and the next turn's first output frame. It includes synthesis and, in conversation mode, text generation. It measures audio boundaries rather than phonemes.

## Fixture verification

TypeScript and five targeted browser tests passed. The matched fixture used Brunette and Julien with lullabot and michael, identical lines and PCM, and controlled synthesis delays. The three buffered gaps were 429.4, 421.3, and 426.7 ms. The streaming gaps were 106.6, 106.7, and 106.6 ms. These values measure the playback pipeline under fixture timing.

## Live Qwen TTS comparison

Chrome played the same four scripted lines in both modes with Brunette and Julien and the lullabot and michael voices. Temporary loopback Gateway and MLX Audio workers used the installed Qwen weights. Both playback modes were warmed before measurement. The test recorded browser audio output boundaries between turns.

| Playback | Turn gaps (ms) | Median (ms) |
|---|---|---:|
| Buffered WAV | 482.8, 573.2, 509.4 | 509.4 |
| Streaming | 285.3, 290.7, 293.3 | 290.7 |

Streaming reduced the median gap by 218.7 ms in this run. The scripted comparison isolates synthesis and playback from resident-model dialogue generation. The continuous dialogue flow also passed its browser fixture.

Memory pressure stayed normal at each request and after the benchmark. The temporary workers shut down after the run. The comparison produced desktop and narrow screenshots and reported zero browser page errors.
