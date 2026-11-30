# Face Mirror refresh — 2026-12-01

The existing Face Mirror used the older facial workbench and advertised Camera Bridge even though it runs `getUserMedia` and MediaPipe in the browser. The served Avatar Labs model was readable. The separate Gateway Camera Bridge asset route returned 503 and is outside this case's runtime path.

1. Reuse the Core-X case shell, navigation rail, dashed portrait inspector and command styles from SAiD Face. Keep the viewport and all performer controls available at desktop and mobile widths. Place the audio-free camera preview in the inspector while tracking.
2. Keep the existing shared Core-X head resolver and the Vite facial asset bridge. MediaPipe uses the package WASM and the Warehouse-backed `face_landmarker.task`. Remove Camera Bridge from the case's service list.
3. Tie the camera stream to the active permission attempt. Stop a late stream, release tracks on stop or failure, clear tracking output and suspend capture when changing the head.
4. Verify the canonical entrypoint in a local preview using synthetic browser streams and the existing model asset. Keep the managed runtime and resident models outside the test.
