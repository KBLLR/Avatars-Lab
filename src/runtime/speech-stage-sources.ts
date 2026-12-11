import type { SpeechSource } from "./speech-stage-formats";

const SOURCE_API = "/api/speech-stage/sources";
const LIMIT = 6;

function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, limit) : "";
}

export async function searchSpeechSources(kind: "web" | "papers", query: string, signal: AbortSignal) {
  const papers = kind === "papers";
  const response = await fetch(papers ? `${SOURCE_API}/papers?source=hybrid&days=7` : `${SOURCE_API}/web`, papers ? { signal } : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, max_results: LIMIT }),
    signal,
  });
  if (response.status === 502 || response.status === 503) {
    throw new Error("Source search is offline. Start Core UI in Core-X Wall and try again.");
  }
  if (!response.ok) throw new Error(`Core-X source search unavailable (HTTP ${response.status}).`);
  const payload = await response.json().catch(() => {
    throw new Error("Core-X source search is unavailable in this preview.");
  });
  if (typeof payload?.error === "string" && payload.error) throw new Error("Core-X search could not return sources.");
  const rows = papers ? payload?.cards : payload?.results;
  if (!Array.isArray(rows)) throw new Error("Core-X search returned an unexpected response.");
  const terms = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const results: { source: SpeechSource; score: number }[] = [];
  for (const row of rows) {
    const title = text(row?.title, 180);
    const snippet = text(papers ? row?.summary : row?.snippet, 340);
    const provider = text(papers ? row?.source : row?.provider, 40);
    const date = text(row?.published_at, 30) || undefined;
    let url: URL;
    try { url = new URL(row?.url); } catch { continue; }
    if (!title || !provider || !["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;
    if (results.some(({ source }) => source.url === url.href)) continue;
    const searchable = `${title} ${snippet} ${Array.isArray(row?.tags) ? row.tags.join(" ") : ""}`.toLowerCase();
    const score = terms.filter((term) => searchable.includes(term)).length;
    if (papers && terms.length > 0 && !score) continue;
    results.push({ source: { title, snippet, provider, date, url: url.href }, score });
  }
  if (papers) results.sort((a, b) => b.score - a.score);
  return {
    sources: results.slice(0, LIMIT).map(({ source }) => source),
    degraded: payload?.degraded === true,
  };
}
