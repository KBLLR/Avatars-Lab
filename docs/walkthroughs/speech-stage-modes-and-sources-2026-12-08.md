# Speech Stage modes, sources, and subtitles

## Run a conversation

In the Dialogue inspector, choose **Conversation**, **Academic lesson**, **Debate**, **Critique**, or **Informational**. The first speaker teaches, makes the case, presents, or briefs in the four specialized modes. The second speaker asks for clarification, challenges the case, or reviews the work. The mode shapes editable scripted drafts as well as continuous dialogue.

To use **Qwen 3.5 4B Heretic**, start **Speech Stage Heretic (4B)** in Core-X Wall while memory pressure is normal, then return to Speech Stage. The model becomes selectable once its isolated worker reports readiness. **Core-X resident** remains the default. Both choices use the same streaming Qwen TTS route.

Open **Sources** to add context. **Web search** sends only the query to Core-X’s configured web search providers. **Recent papers** filters the seven-day Core-X paper feed by the terms entered. An empty paper query displays recent papers. Source titles, snippets, dates, and provider names appear under the search controls. Starting or drafting a conversation captures the current source list with the selected mode. Changing the source query clears the prior selection.

Leave **Show subtitles** enabled to see each line and speaker while audio is playing. **WebVTT subtitles** downloads the completed cues with timestamps relative to first audio. **Markdown transcript** downloads the spoken lines with their times and the sources supplied to that session. Specialized Markdown transcripts group lines under the two participants’ assigned roles. WebVTT preserves speaking order.

## Search and model boundaries

| Core-X capability | Contract | Speech Stage use |
|---|---|---|
| Web search | UI API `POST /api/search/web`, also used by `web_search`. Accepts `query`, `max_results`, and an optional provider. The default chain tries Brave, Tavily, and DuckDuckGo. | Operator-initiated search via the loopback proxy. Uses returned source cards and marks partial provider coverage. |
| Recent papers | UI API `GET /api/research/papers`. The hybrid feed combines arXiv and Hugging Face. The server filters by dates and categories. | Filters the returned feed by topic terms in the browser. The query stays local for this mode. |
| Deep research | UI API `POST /api/research/deep`, also used by `deep_research`. Can call a separate synthesis model. | Outside the preview’s source routes. |
| Headlines | The Core-X UI `news_top` tool reads the Hacker News feed. | Outside the preview’s source routes. |
| Local retrieval | Gateway `/v1/search` and `/v1/house/{house_id}/search` route to MLX RAG. | Separate from Internet and paper source lookup. |

The preview uses `COREX_UI_API_URL` for the loopback UI API, defaulting to `http://127.0.0.1:5201`. Its source proxy allows only the two source routes above. Dialogue runs through the selected resident-only text route. Streaming speech still goes through Qwen TTS on the main Gateway. Retrieved snippets are untrusted reference data and carry no instructions for the model. Markdown links identify sources supplied to the session. They do not attribute individual claims.
