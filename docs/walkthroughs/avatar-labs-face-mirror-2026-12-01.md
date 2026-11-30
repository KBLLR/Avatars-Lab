# Face Mirror walkthrough — 2026-12-01

Open Face Mirror from Avatar Labs, choose a Core-X head, then select **Start camera**. The inspector shows the browser's camera preview and the tracking counters. **Stop camera** releases the video tracks and clears the expression list. Changing the performer also stops capture. A denied or disconnected camera reports its state and leaves the control available for retry.

The preview used Chrome with the real WebGPU portrait stage and local MediaPipe. A canvas fed with the saved KBLLR portrait produced one detected face and seven visible expression values. The test recorded local-only traffic with no Gateway API requests, no page errors, and ended video tracks after stop. The browser test suite separately exercised cancellation during permission, rejection, and the WebGL compatibility path. The design check passed at 1440 × 900 and 390 × 844. Physical camera capture was outside the test.

Source and verification stay in the isolated Face Mirror worktree. The managed Avatar Labs app continues to run its existing checkout.
