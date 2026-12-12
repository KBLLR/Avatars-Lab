export interface Human {
  id: string; name: string; createdAt: string; glb: string; file: string; thumbnail: string | null;
  spec: Record<string, any> | null; gender: string | null; sizeBytes?: number; sha256?: string | null;
  metadata?: Record<string, unknown>;
  source: "local" | "warehouse"; warehouseId?: string;
}

const HOUSE = "avatar-labs";
const SOURCE = "humans-on-demand";

const readJson = async (response: Response) => {
  if (!response.ok) throw new Error(`Warehouse error (${response.status}): ${(await response.text()).slice(0, 200)}`);
  return response.json();
};

/** Same Warehouse service and publish contract the Performance Engine uses (POST /publish, GET /query, /item, /stream). */
export class AvaraWarehouse {
  constructor(readonly baseUrl: string) { this.baseUrl = baseUrl.replace(/\/$/, ""); }

  itemId(localId: string) { return `avatar-labs-human-${localId}`; }
  streamUrl(id: string) { return `${this.baseUrl}/stream/${encodeURIComponent(id)}`; }

  async exists(id: string): Promise<boolean> {
    const response = await fetch(`${this.baseUrl}/item/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(4000) });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`Warehouse check failed (${response.status}).`);
    return true;
  }

  async list(): Promise<Human[]> {
    const query = new URL(`${this.baseUrl}/query`);
    for (const [key, value] of Object.entries({ house: HOUSE, source: SOURCE, kind: "3d", sort: "recent", limit: "50" })) query.searchParams.set(key, value);
    const payload = await readJson(await fetch(query, { signal: AbortSignal.timeout(4000) })) as { items?: any[] };
    return (payload.items ?? []).map((item) => {
      const metadata = item.capabilities?.human_build;
      const spec = metadata?.spec ?? item.capabilities?.human_spec ?? null;
      return {
        id: item.capabilities?.humans_on_demand?.build ?? item.id, name: item.display_name || item.filename || item.id,
        createdAt: item.modified_at || item.created_at || "", glb: this.streamUrl(item.id), file: item.filename || "human.glb",
        thumbnail: null, metadata, spec, gender: spec?.gender ?? null, source: "warehouse" as const, warehouseId: item.id,
      };
    });
  }

  /** Publishes a new item only. Refuses if the item ID already exists, so nothing is overwritten. */
  async save(human: Human): Promise<string> {
    const id = this.itemId(human.id);
    if (await this.exists(id)) throw new Error("This human is already in the Warehouse; nothing was overwritten.");
    const glb = await fetch(human.glb);
    if (!glb.ok) throw new Error(`Could not read the GLB (${glb.status}).`);
    const form = new FormData();
    form.append("file", new File([await glb.blob()], human.file, { type: "model/gltf-binary" }), human.file);
    form.append("metadata", JSON.stringify({
      id, kind: "3d", source: SOURCE, house: HOUSE,
      path: `houses/${HOUSE}/humans-on-demand/${human.id}/${human.file}`,
      filename: human.file, display_name: human.name,
      tags: ["avatar-labs", "humans-on-demand", "avara", "human-generator", "talkinghead", "arkit", "oculus-visemes", "mixamo"],
      storage_tier: "T0-local", actor: "avara", surface: "avatar-labs", enrich: false,
      capabilities: {
        human_spec: human.spec,
        human_build: human.metadata ? { ...human.metadata, warehouseId: id } : undefined,
        humans_on_demand: { build: human.id, sha256: human.sha256 ?? null, size_bytes: human.sizeBytes ?? null,
          license: "Human Generator export: private, keep in the local Warehouse; never publish or commit." },
      },
    }));
    const payload = await readJson(await fetch(`${this.baseUrl}/publish`, { method: "POST", body: form })) as { id?: string };
    if (!payload.id) throw new Error("The Warehouse did not return an item ID.");
    return payload.id;
  }
}
