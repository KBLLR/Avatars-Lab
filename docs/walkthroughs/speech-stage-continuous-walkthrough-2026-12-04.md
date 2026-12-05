# Continuous conversation in Speech Stage

1. Choose two avatars and their voices. Enter an optional topic in **Conversation**.
2. Select **Start Conversation**. Speaker A opens, then each avatar responds to the other's last completed line. The inspector shows the most recent 30 lines.
3. Select **Stop** to interrupt the current turn. A new conversation starts with fresh context.
4. Use **Generate Dialogue** or **Play Dialogue** for a four-turn scripted rehearsal. Continuous mode preserves those editable lines.

Speech Stage uses the active resident text model through the Gateway and Qwen TTS for speech. If the Gateway refuses a turn or speech fails, the session stops and shows the error.
