# Vocal playback in Stage Director and Performance Engine

1. Share a decoded vocal envelope across the two cases. Require the vocal WAV to start at the score's time origin and include leading and trailing silence. Reject duration mismatches over 100 ms.
2. Keep the existing score transport and stage cues. Use TalkingHead markers in Stage Director and the score clock in Performance Engine. Gate the former's full-mix HeadAudio visemes for song playback. Use the existing actor cues in Performance Engine, with the first actor as the soloist when no vocal cues exist.
3. Reuse the Audio Lab Gateway contract for submitting a separation job and opening a finished session. Keep the vocal attachment session-local. Reload or import requires attaching it again.
4. Verify a loud instrumental break, a return to vocals, and neutral at stop with prepared WAV fixtures. Verify the separator contract with fixture responses and read an existing session from the live Gateway.
