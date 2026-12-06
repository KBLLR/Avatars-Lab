# Keep a Speech Stage conversation going

1. In **Conversation ending**, leave **Keep going** selected and start a conversation. Speech Stage keeps requesting alternating replies and streaming them through Qwen TTS.
2. Use **Send idea** to steer the next reply. If several drafts fail the role or repetition checks, Speech Stage pauses. Send a new idea to continue with the same speaker and transcript.
3. Use **Wrap up** when you want a final spoken line. Use **Stop** to interrupt immediately. Choose **End naturally** before starting if you want the model to decide when to close.

The model's ending cues apply in End naturally. In Keep going, the stage requests a fresh line when the model tries to sign off.

The browser fixtures verified both ending choices, pause and resume, and the existing Wrap up and Stop actions. In a live Rick and Dan run with resident Qwen 3.5 2B and streaming Qwen TTS, eight turns played. The conversation paused twice when the model could not produce a usable line. A new idea resumed each pause, and Stop ended the run. Median turn gap was 1,248 ms in this run. Memory pressure was normal and swap stayed at zero.
