import { CanvasTexture, Color, EquirectangularReflectionMapping, SRGBColorSpace, Vector3 } from "three";
import type { Scene, Texture } from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import type { TalkingHead } from "@met4citizen/talkinghead";
import type { AvatarId, DuoHeadManager } from "../avatar/duo-head-manager";
import { searchBackdrops, type BackdropResult } from "./speech-stage-backdrop-search";

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_WIDTH = 2048;
const MAX_BACKDROPS = 4;
const KEY_COLORS = [new Color(0xffe6c6), new Color(0xdce9ff)];

type Backdrop = { label: string; texture: Texture; panorama: boolean; aspect: number; credit?: BackdropResult };
type Studio = {
  head: TalkingHead; scene: Scene; position: Vector3; target: Vector3;
  keyPosition: Vector3; keyColor: Color;
  background: Scene["background"]; environment: Scene["environment"];
};

async function downloadImage(value: string) {
  const url = new URL(value, location.origin);
  const localThumbnail = url.origin === location.origin && /^\/api\/speech-stage\/backdrop-thumbnail\/[a-f0-9-]{36}$/iu.test(url.pathname);
  if (!localThumbnail && (url.protocol !== "https:" || url.username || url.password)) throw new Error("Use a direct HTTPS image URL.");
  const response = await fetch(url, {
    credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || !response.body) throw new Error("The image could not be downloaded.");
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      bytes += chunk.byteLength;
      if (bytes > MAX_IMAGE_BYTES) throw new Error("Choose an image under 12 MiB.");
      chunks.push(chunk.slice().buffer);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const name = decodeURIComponent(url.pathname.split("/").pop() || "Downloaded image");
  return new File(chunks, name, { type: (response.headers.get("content-type") ?? "").split(";")[0] });
}

async function readBackdrop(file: File, panorama: boolean): Promise<Backdrop> {
  if (!file.size || file.size > MAX_IMAGE_BYTES) throw new Error("Choose an image under 12 MiB.");
  const hdr = /\.hdr$/i.test(file.name);
  if (!hdr && !/^image\/(?:png|jpeg|webp)$/i.test(file.type)) throw new Error("Choose a JPG, PNG, WebP, or Radiance HDR image.");
  const url = URL.createObjectURL(file);
  try {
    if (hdr) {
      const header = await file.slice(0, 4096).text();
      const size = header.match(/^[-+]Y\s+(\d+)\s+[-+]X\s+(\d+)\b/mu);
      if (!size || Number(size[1]) * 2 !== Number(size[2]) || Number(size[2]) > MAX_IMAGE_WIDTH) {
        throw new Error("Use a 2:1 Radiance HDR panorama up to 2048 pixels wide.");
      }
      const texture = await new HDRLoader().loadAsync(url);
      texture.mapping = EquirectangularReflectionMapping;
      return { label: file.name, texture, panorama: true, aspect: 2 };
    }
    const image = new Image();
    image.src = url;
    await image.decode();
    if (panorama && Math.abs(image.naturalWidth / image.naturalHeight - 2) > 0.02) {
      throw new Error("A 360° panorama must have a 2:1 aspect ratio.");
    }
    const scale = Math.min(1, MAX_IMAGE_WIDTH / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    if (panorama) texture.mapping = EquirectangularReflectionMapping;
    return { label: file.name, texture, panorama, aspect: canvas.width / canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function backdropCredit(result: BackdropResult) {
  const link = (text: string, href: string) => {
    const anchor = document.createElement("a");
    anchor.textContent = text;
    anchor.href = href;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    return anchor;
  };
  const credit = document.createDocumentFragment();
  credit.append(link(result.title, result.source));
  if (result.creator) credit.append(` by ${result.creator}`);
  credit.append(" · ", link(result.license, result.licenseUrl));
  return credit;
}

export class SpeechStageScene {
  private readonly camera = document.querySelector<HTMLInputElement>("#speech-camera-cues")!;
  private readonly lighting = document.querySelector<HTMLInputElement>("#speech-light-cues")!;
  private readonly rotate = document.querySelector<HTMLInputElement>("#speech-cycle-backdrops")!;
  private readonly panorama = document.querySelector<HTMLInputElement>("#speech-panorama")!;
  private readonly files = document.querySelector<HTMLInputElement>("#speech-backdrop-file")!;
  private readonly url = document.querySelector<HTMLInputElement>("#speech-backdrop-url")!;
  private readonly add = document.querySelector<HTMLButtonElement>("#speech-download-backdrop")!;
  private readonly clear = document.querySelector<HTMLButtonElement>("#speech-clear-backdrops")!;
  private readonly choice = document.querySelector<HTMLSelectElement>("#speech-backdrop")!;
  private readonly feedback = document.querySelector<HTMLOutputElement>("#speech-backdrop-status")!;
  private readonly attribution = document.querySelector<HTMLElement>("#speech-backdrop-credit")!;
  private readonly searchForm = document.querySelector<HTMLFormElement>("#speech-backdrop-search")!;
  private readonly query = document.querySelector<HTMLInputElement>("#speech-backdrop-query")!;
  private readonly find = document.querySelector<HTMLButtonElement>("#speech-find-backdrops")!;
  private readonly searchStatus = document.querySelector<HTMLOutputElement>("#speech-backdrop-search-status")!;
  private readonly searchResults = document.querySelector<HTMLUListElement>("#speech-backdrop-results")!;
  private readonly reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly backdrops: Backdrop[] = [];
  private readonly resultButtons = new Map<string, { button: HTMLButtonElement; title: string }>();
  private readonly position = new Vector3();
  private readonly target = new Vector3();
  private readonly keyPosition = new Vector3();
  private duo: DuoHeadManager | null = null;
  private studio: Studio | null = null;
  private speaker: AvatarId | null = null;
  private gazeMs = 0;
  private speaking = false;
  private cameraDriven = false;
  private lightDriven = false;
  private importing = false;

  constructor(private readonly stage: HTMLElement, private readonly topic: HTMLInputElement) {
    new ResizeObserver(() => this.fitBackdrop()).observe(stage);
    this.choice.addEventListener("change", () => this.applyBackdrop());
    this.files.addEventListener("change", () => {
      const file = this.files.files?.[0];
      this.files.value = "";
      if (file) void this.import(() => Promise.resolve(file));
    });
    this.add.addEventListener("click", () => {
      if (this.url.reportValidity()) void this.import(() => downloadImage(this.url.value.trim()));
    });
    this.searchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!this.find.disabled) void this.findBackdrops();
    });
    this.clear.addEventListener("click", () => {
      this.choice.replaceChildren(new Option("Studio", ""));
      this.applyBackdrop();
      this.backdrops.splice(0).forEach(({ texture }) => texture.dispose());
      this.rotate.checked = false;
      this.rotate.disabled = true;
      this.feedback.textContent = "";
      this.updateImportControls();
    });
  }

  attach(duo: DuoHeadManager | null) {
    this.duo = duo;
    this.speaker = null;
    this.speaking = false;
    this.cameraDriven = false;
    this.lightDriven = false;
    const head = duo?.getHead("avatar_a");
    this.studio = head ? {
      head, scene: head.scene,
      position: head.camera.position.clone(), target: head.controls.target.clone(),
      keyPosition: head.lightDirect.position.clone(), keyColor: head.lightDirect.color.clone(),
      background: head.scene.background, environment: head.scene.environment,
    } : null;
    this.applyBackdrop();
  }

  beginTurn(speaker: AvatarId, index: number) {
    this.speaker = speaker;
    this.speaking = true;
    this.renewGaze();
    if (this.rotate.checked && this.backdrops.length > 1) {
      this.choice.value = String(index % this.backdrops.length);
      this.applyBackdrop();
    }
  }

  endTurn() { this.speaking = false; }

  reset() {
    this.endTurn();
    this.speaker = null;
  }

  update(dt: number) {
    const studio = this.studio;
    if (!studio) return;
    const elapsed = Math.min(Math.max(dt, 0), 50);
    if (this.speaking && (this.gazeMs -= elapsed) <= 0) this.renewGaze();
    const side = this.speaker === "avatar_a" ? -1 : 1;
    const cameraCue = this.speaker !== null && this.camera.checked && !this.reducedMotion.matches;
    const lightCue = this.speaker !== null && this.lighting.checked;
    const ease = 1 - Math.exp(-elapsed / 280);
    const { head } = studio;
    if (cameraCue || this.cameraDriven) {
      this.position.copy(studio.position);
      this.target.copy(studio.target);
      if (cameraCue) {
        this.position.lerp(studio.target, 0.07);
        this.position.x += side * 0.13;
        this.target.x += side * 0.11;
      }
      head.camera.position.lerp(this.position, ease);
      head.controls.target.lerp(this.target, ease);
      head.controls.update();
      this.cameraDriven = cameraCue || head.camera.position.distanceToSquared(this.position) > 0.000001 ||
        head.controls.target.distanceToSquared(this.target) > 0.000001;
    }
    if (lightCue || this.lightDriven) {
      this.keyPosition.copy(studio.keyPosition);
      if (lightCue) this.keyPosition.x += side * 0.65;
      head.lightDirect.position.lerp(this.keyPosition, ease);
      head.lightDirect.color.lerp(lightCue ? KEY_COLORS[side === -1 ? 0 : 1] : studio.keyColor, ease);
      this.lightDriven = lightCue || head.lightDirect.position.distanceToSquared(this.keyPosition) > 0.000001;
      if (!this.lightDriven) head.lightDirect.color.copy(studio.keyColor);
    }
  }

  private renewGaze() {
    this.gazeMs = 2200;
    if (!this.duo || !this.speaker) return;
    this.duo.setMutualGaze();
    this.duo.getHead(this.speaker)?.lookAtCamera(2400);
    const listener = this.speaker === "avatar_a" ? "avatar_b" : "avatar_a";
    this.duo.getHead(listener)?.lookAtCamera(2400);
  }

  private applyBackdrop() {
    const asset = this.choice.value === "" ? undefined : this.backdrops[Number(this.choice.value)];
    this.attribution.hidden = !asset?.credit;
    this.attribution.replaceChildren(...(asset?.credit ? [backdropCredit(asset.credit)] : []));
    const studio = this.studio;
    if (!studio) return;
    studio.scene.background = asset?.texture ?? studio.background;
    // Three.js prefilters equirectangular environment textures for standard materials.
    studio.scene.environment = asset?.panorama ? asset.texture : studio.environment;
    this.fitBackdrop();
  }

  private fitBackdrop() {
    const asset = this.backdrops[Number(this.choice.value)];
    if (this.choice.value === "" || !asset || asset.panorama) return;
    const { repeat, offset } = asset.texture;
    const aspect = Math.max(1, this.stage.clientWidth) / Math.max(1, this.stage.clientHeight);
    repeat.set(Math.min(1, aspect / asset.aspect), Math.min(1, asset.aspect / aspect));
    offset.set((1 - repeat.x) / 2, (1 - repeat.y) / 2);
  }

  private async findBackdrops() {
    const query = this.query.value.trim() || this.topic.value.trim();
    if (!query) {
      this.searchStatus.textContent = "Enter a dialogue topic or a backdrop search query.";
      this.query.focus();
      return;
    }
    this.find.disabled = true;
    this.searchStatus.textContent = "Searching Openverse…";
    this.renderResults([]);
    try {
      const results = await searchBackdrops(query, AbortSignal.timeout(15_000));
      this.renderResults(results);
      this.searchStatus.textContent = results.length
        ? `${results.length} ${results.length === 1 ? "image" : "images"} found. Add up to ${MAX_BACKDROPS} to the stage.`
        : "No matching images. Try a shorter scene description.";
    } catch (error) {
      this.searchStatus.textContent = error instanceof TypeError || error instanceof DOMException
        ? "Could not reach Openverse. Try again."
        : error instanceof Error ? error.message : "Could not search for backdrops.";
    } finally {
      this.find.disabled = false;
    }
  }

  private renderResults(results: BackdropResult[]) {
    this.resultButtons.clear();
    this.searchResults.hidden = results.length === 0;
    this.searchResults.replaceChildren(...results.map((result) => {
      const card = document.createElement("li");
      const image = document.createElement("img");
      image.alt = "";
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.addEventListener("error", () => { image.hidden = true; }, { once: true });
      image.src = result.preview;
      const caption = document.createElement("div");
      caption.className = "speech-stage__backdrop-credit";
      caption.append(backdropCredit(result));
      const button = document.createElement("button");
      button.type = "button";
      button.className = "facial-command";
      button.addEventListener("click", () => {
        void this.import(() => downloadImage(result.preview), result);
      });
      this.resultButtons.set(result.id, { button, title: result.title });
      card.append(image, caption, button);
      return card;
    }));
    this.updateImportControls();
  }

  private updateImportControls() {
    this.files.disabled = this.importing;
    this.add.disabled = this.importing;
    this.clear.disabled = this.importing || !this.backdrops.length;
    const full = this.backdrops.length >= MAX_BACKDROPS;
    for (const [id, { button, title }] of this.resultButtons) {
      const added = this.backdrops.some(({ credit }) => credit?.id === id);
      button.textContent = added ? "Added" : full ? "Queue full" : "Add backdrop";
      button.setAttribute("aria-label", `${button.textContent} ${title}`);
      button.disabled = added || full || this.importing;
    }
  }

  private async import(source: () => Promise<File>, credit?: BackdropResult) {
    if (this.importing || (credit && this.backdrops.some((asset) => asset.credit?.id === credit.id))) return;
    if (this.backdrops.length >= MAX_BACKDROPS) {
      this.feedback.textContent = "Clear the current backdrops before adding more.";
      return;
    }
    const panorama = !credit && this.panorama.checked;
    this.importing = true;
    this.updateImportControls();
    this.feedback.textContent = "Loading backdrop…";
    try {
      const asset = await readBackdrop(await source(), panorama);
      if (credit) {
        asset.label = credit.title;
        asset.credit = credit;
      }
      const id = String(this.backdrops.push(asset) - 1);
      this.choice.add(new Option(asset.label.slice(0, 100), id));
      this.choice.value = id;
      this.applyBackdrop();
      this.rotate.disabled = this.backdrops.length < 2;
      if (credit && this.backdrops.length === 2) this.rotate.checked = true;
      this.feedback.textContent = credit ? `Added ${credit.title} to the backdrop queue.`
        : asset.panorama ? "360° environment ready." : "Photo backdrop ready.";
    } catch (error) {
      this.feedback.textContent = error instanceof TypeError
        ? "The host did not allow this download. Save the image locally and add the file."
        : error instanceof Error ? error.message : "The image could not be opened.";
    } finally {
      this.importing = false;
      this.updateImportControls();
    }
  }
}
