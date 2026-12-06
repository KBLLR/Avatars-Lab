# Steer a Speech Stage conversation

1. Pick two avatars and their voices. Add optional roles in **Cast and Voices** to give the characters distinct perspectives for the scene.
2. Set a topic and choose **Start Conversation**. Each turn uses the current speaker's role and the preceding exchange.
3. Enter an **Idea for the next reply** and choose **Send idea** or press Enter. The stage shows when the idea is queued and who receives it. An in-progress reply can finish first.
4. Choose **Wrap up** to let the current turn finish and request one final takeaway. Speech Stage also ends when a generated turn closes the conversation. **Stop** cancels immediately.

Speech Stage passes accepted lines through the same streaming and buffered Qwen TTS paths. Recent wording checks catch repeated lines and some role errors. The model can still produce weak or off-topic replies, especially with a long exchange.

## Verification

`npm run verify` and seven targeted browser tests passed. The fixtures cover a queued idea reaching the next reply, rewriting self-address and reused phrasing, automatic close, Wrap up, and Stop during an in-flight turn.

A live browser run used resident Qwen 3.5 2B and streamed seven alternating Rick and Dan turns through Qwen TTS with vito and sasha. The injected captioned-preview idea appeared in Dan's next reply. The conversation moved from projector choice to venue and power. One reply wandered back to an outdoor screen. Wrap up produced a final commitment and both avatars returned to Ready with no further text or audio requests. The median full-conversation gap was 1,747 ms. Memory pressure was normal and swap stayed at zero.
