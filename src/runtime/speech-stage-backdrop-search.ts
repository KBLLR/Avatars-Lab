const OPENVERSE = "https://api.openverse.org/v1/images/";
const RESULT_LIMIT = 8;

export type BackdropResult = {
  id: string;
  title: string;
  creator: string;
  source: string;
  license: string;
  licenseUrl: string;
  preview: string;
};

function httpsLink(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/gu, " ").slice(0, limit) : "";
}

export async function searchBackdrops(query: string, signal: AbortSignal): Promise<BackdropResult[]> {
  const endpoint = new URL(OPENVERSE);
  endpoint.search = new URLSearchParams({
    q: query.slice(0, 240), page_size: String(RESULT_LIMIT), aspect_ratio: "wide", license_type: "modification",
  }).toString();
  const response = await fetch(endpoint, { credentials: "omit", referrerPolicy: "no-referrer", signal });
  if (response.status === 429) throw new Error("Openverse search is busy. Try again shortly.");
  if (!response.ok) throw new Error(`Openverse image search unavailable (HTTP ${response.status}).`);
  const payload = await response.json();
  if (!Array.isArray(payload?.results)) throw new Error("Openverse returned an unexpected response.");

  const results = new Map<string, BackdropResult>();
  for (const row of payload.results.slice(0, RESULT_LIMIT)) {
    const id = row?.id;
    if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(id)) continue;
    const licenseUrl = httpsLink(row.license_url);
    const license = text(row.license, 18);
    if (!licenseUrl || !license) continue;
    const version = text(row.license_version, 8);
    const label = license === "pdm" ? "Public Domain Mark" : license === "cc0" ? "CC0" : `CC ${license.toUpperCase()}`;
    results.set(id, {
      id,
      title: text(row.title, 100) || "Untitled image",
      creator: text(row.creator, 100),
      source: httpsLink(row.foreign_landing_url) || `https://openverse.org/image/${id}`,
      license: [label, version].filter(Boolean).join(" "),
      licenseUrl,
      preview: `/api/speech-stage/backdrop-thumbnail/${id}`,
    });
  }
  return [...results.values()];
}
