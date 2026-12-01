# MLX Conversation Lab walkthrough

The isolated preview used the bundled Brunette fixture and opened the existing MLX Conversation route. Chrome initialized the avatar canvas and reported Avatar ready. The viewport remained contained, voice detection could be selected, and recording stayed disabled before session start. Qwen showed its default voice for the fixture because the fixture's named voice belongs to Kokoro.

With the generated runtime manifest absent, Vite returned its HTML shell with HTTP 200 on that URL. The shared avatar loader now treats that as an unusable manifest and tries the checked-in manifest. The same browser preview then loaded the fixture successfully.

Ten transport fixtures passed across MLX Conversation and MuseTalk. They exercised Mistral tool declarations and continuation with the same call ID, rejection of a different admitted model, and the existing explicit-model client route. The browser check exercised the shell and avatar, while live microphone capture, transcription, text inference and speech playback remain unverified. The broker stayed in observe mode.

Full TypeScript, modernization, and the isolated production Vite build passed. Vite reported large bundle chunks. Manifest validation passed in the shared checkout. The clean-handoff script also reported existing local changes and the model volume link in that checkout.
