import type { TalkingHead } from "@met4citizen/talkinghead";
import schema from "../../docs/skills/humans-on-demand/human-spec.schema.json";
import ranges from "../../docs/skills/humans-on-demand/ranges.json";
import { deepMerge, safeRange, validateSpec, type Spec } from "./spec";
import { proposeNames, type Palette } from "./naming";
import { liveGroups, morphTargets, previewIris, previewMaterials } from "./live";

const library = {
  "clothing.outfit.item": "Outfits", "clothing.footwear.item": "Footwear",
  "clothing.outfit.pattern": "Fabric patterns", "hair.head.style": "Hairstyles",
  "hair.faceHair.style": "Facial hair", "skin.texture": "Skin textures",
  basePreset: "Human presets", expression: "Expression references", pose: "Pose references",
};
type Item = { group: string; gender: string | null; label: string; value: string; id: string };
const recipe = {
  age: "Age & height", face: "Face proportions", body: "Body proportions", skin: "Skin finish",
  "skin.makeup": "Makeup & shadow", "hair.head": "Hair colour", "hair.faceHair": "Facial hair colour", "hair.eyebrows": "Eyebrows",
  clothing: "Garment colours",
};
const title = (text: string) => text.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, c => c.toUpperCase());
const get = (obj: any, path: string) => path.split(".").reduce((o, field) => o?.[field], obj);
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "") => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};
const $ = <T extends HTMLElement>(id: string) => document.getElementById("studio-" + id) as T;

export function studio(getSpec: () => Spec, change: (draft: Spec, key: string) => void, names: () => string[]) {
  const category = $<HTMLSelectElement>("section"), list = $("list"), hint = $("hint"), status = $("change");
  const name = $<HTMLInputElement>("name"), iris = $<HTMLInputElement>("iris");
  const theme = $<HTMLSelectElement>("theme");
  const modes = document.querySelectorAll<HTMLButtonElement>("[data-studio]");
  let split = false;
  let page = "library", gender = getSpec().gender;
  let items: Item[] = [], palette: Palette | undefined, loaded = false;
  let preview: TalkingHead | undefined, tint: ReturnType<typeof previewIris> | undefined;
  let finishes: ReturnType<typeof previewMaterials> = [];
  let originalIris: string | undefined, lastIris: string | undefined;
  const tabs = new Map<string, string>();
  const edit = (path: string, value: unknown, label?: string) => {
    const draft = structuredClone(getSpec());
    if (value === undefined) {
      const remove = (node: Record<string, any>, [field, ...rest]: string[]) => {
        if (rest.length && node[field]) {
          remove(node[field], rest);
          if (Object.keys(node[field]).length) return;
        }
        delete node[field];
      };
      remove(draft, path.split("."));
    } else {
      deepMerge(draft, path.split(".").reduceRight<any>((v, key) => ({ [key]: v }), value));
    }
    const error = validateSpec(draft)[0];
    if (error) { status.textContent = error; return false; }
    change(draft, path);
    status.textContent = label ?? "";
    return true;
  };

  function showNames() {
    const proposals = $("proposals");
    proposals.replaceChildren();
    if (!palette) {
      $("reason").textContent = "Core-X naming skill unavailable. You can still enter a name.";
      return;
    }
    const result = proposeNames(palette, getSpec(), [...names(), getSpec().name], theme.value);
    $("reason").textContent = result.names.length ? result.tone + " · Checked against the loaded gallery and protected names." : "Try another naming style.";
    for (const candidate of result.names) {
      const button = el("button", candidate);
      button.onclick = () => {
        edit("name", candidate, "Name selected for the next build.");
        $("namer").click();
      };
      proposals.append(button);
    }
  }
  $("namer").onclick = () => {
    const open = $("names").hidden;
    $("names").hidden = !open;
    $("namer").setAttribute("aria-expanded", String(open));
    if (open) showNames();
  };
  theme.onchange = showNames;
  name.onchange = () => {
    if (!name.value.trim() || !edit("name", name.value.trim())) name.value = getSpec().name;
  };
  iris.oninput = () => edit("eyes.irisColor", iris.value, tint?.available ? "Iris preview · Refined by Blender on rebuild." : "Iris colour applies on build.");
  $("undo-iris").onclick = () => edit("eyes.irisColor", originalIris);

  function gallery(key: string, list = $("list"), hint = $("hint")) {
    list.dataset.gallery = key;
    list.replaceChildren();
    const matches = items.filter(i => i.group === key && (!i.gender || i.gender === gender));
    const reference = key === "pose" || key === "expression";
    hint.textContent = !loaded ? "Reading local previews…" : !matches.length ? "No local previews available." :
      matches.length + (reference ? " references · Not baked into the rig." : " options · " + (gender === "male" ? "Men" : "Women") + " · Next build");
    for (const item of matches) {
      const button = el("button");
      button.dataset.item = item.value;
      button.setAttribute("aria-pressed", String(get(getSpec(), key) === item.value));
      const img = el("img");
      img.alt = "";
      img.loading = "lazy";
      img.src = "/api/avara/thumb/" + item.id;
      img.onerror = () => { img.hidden = true; };
      button.append(img, el("span", item.label));
      button.onclick = () => {
        if (reference) {
          const large = button.classList.toggle("expanded");
          button.setAttribute("aria-pressed", String(large));
        } else edit(key, item.value, item.label + " · Next build");
      };
      list.append(button);
    }
    if (key.startsWith("hair.") || key.endsWith(".pattern")) {
      const clear = el("button", key === "hair.head.style" ? "Bald" : "None");
      clear.onclick = () => edit(key, null, "Removed from the next build.");
      list.append(clear);
    }
  }

  function range(label: string, min: number, max: number, step: number, value: number, fn: (v: number) => void) {
    const row = el("label"), output = el("output", String(value)), input = el("input");
    Object.assign(input, { type: "range", min, max, step, value });
    input.setAttribute("aria-label", label);
    input.oninput = () => { output.value = input.value; fn(input.valueAsNumber); };
    row.append(el("span", label), input, output);
    list.append(row);
    return input;
  }

  function live(key: string) {
    if (!preview) { hint.textContent = "Open a built human to preview expressions."; return; }
    if (key === "finishes") {
      hint.textContent = "Preview only · Use Next build for saved garment colours.";
      const reset = el("button", "Reset materials");
      reset.onclick = () => { finishes.forEach(item => item.reset()); draw(); };
      list.append(reset);
      for (const material of finishes) {
        const { values } = material;
        const row = el("label", material.name), color = el("input");
        color.type = "color";
        color.value = values.tint;
        color.oninput = () => { values.tint = color.value; material.update(); };
        row.append(color);
        list.append(row);
        range(material.name + " brightness", 0, 2, .01, values.strength, v => {
          values.strength = v;
          material.update();
        });
        range(material.name + " roughness", 0, 1, .01, values.roughness, v => {
          values.roughness = v;
          material.update();
        });
      }
      return;
    }
    hint.textContent = "Preview only · Zero returns control to the animator.";
    const head = preview;
    const reset = el("button", "Release all expressions");
    reset.onclick = () => {
      for (const group of Object.values(liveGroups)) for (const morph of group)
        for (const target of morphTargets(head, morph)) head.setFixedValue(target, null);
      draw();
    };
    const tools = el("div"), link = el("button", split ? "Control together" : "Separate sides");
    tools.className = "studio-live-tools";
    link.onclick = () => { split = !split; draw(); };
    tools.append(link, reset);
    list.append(tools);
    for (const morph of liveGroups[key as keyof typeof liveGroups]) {
      const targets = morphTargets(head, morph);
      if (!targets.length) continue;
      for (const keys of split ? targets.map(target => [target]) : [targets]) {
        const value = (head.mtAvatar[keys[0]].fixed ?? 0) * 100;
        const id = split ? keys[0] : morph;
        const input = range(title(id), 0, 100, 1, Math.round(value), v => {
          for (const target of keys) head.setFixedValue(target, v ? v / 100 : null);
        });
        input.dataset.morph = id;
      }
    }
  }

  function browStyles(container: HTMLElement) {
    const row = el("label", "HG brow set"), select = el("select");
    select.add(new Option("Inherit preset", ""));
    for (const id of schema.properties.hair.properties.eyebrows.properties.style.enum)
      select.add(new Option(id.replace("Eyebrows_", "Set "), id));
    select.value = get(getSpec(), "hair.eyebrows.style") ?? "";
    select.onchange = () => edit("hair.eyebrows.style", select.value || undefined, "Eyebrows · Next build");
    select.dataset.browSet = "";
    row.append(select);
    container.append(row);
  }

  function sliders(group: string) {
    hint.textContent = "Next build · Untouched settings inherit the preset.";
    const spec = getSpec();
    if (group === "hair.eyebrows") browStyles(list);
    if (group === "face" || group === "body") {
      const properties = schema.properties[group].properties;
      for (const key of Object.keys(properties)) {
        const bounds = safeRange(gender, key);
        if (!bounds || !ranges.keys.some(r => r.gender === gender && r.key === key && r.swept && r.category !== "face_presets")) continue;
        const path = group + "." + key;
        range(title(key), bounds.safeMin, bounds.safeMax, .01, get(spec, path) ?? 0, v => edit(path, v));
      }
    } else if (group === "clothing") {
      hint.textContent = "Next build · Available colour channels vary by garment.";
      for (const [part, channels] of [["outfit", ["Main Color_C0", "Stitches", "Buttons"]], ["footwear", ["Main Color_C0", "Sole", "Laces"]]] as const) {
        for (const channel of channels) {
          const path = "clothing." + part + ".colors." + channel;
          const input = el("input"), row = el("label", title(part) + " · " + (channel === "Main Color_C0" ? "Main" : channel));
          input.type = "color";
          input.value = get(spec, path) ?? "#808080";
          input.oninput = () => edit(path, input.value);
          row.append(input);
          list.append(row);
        }
      }
      range("Pattern opacity", 0, 1, .01, get(spec, "clothing.outfit.patternOpacity") ?? 1, v => edit("clothing.outfit.patternOpacity", v));
    } else {
      for (const name of group === "age" ? ["age", "height"] : [group]) {
        const props = name.split(".").reduce((node, key) => node.properties[key], schema as any).properties;
        for (const [key, rule] of Object.entries<any>(props)) {
          if (name === "skin.makeup") {
            if (/Shadow$/.test(key) !== (gender === "male")) continue;
            if (rule.type === "string") {
              const row = el("label", title(key)), color = el("input");
              color.type = "color";
              const field = name + "." + key;
              color.value = get(spec, field) ?? "#97585b";
              color.oninput = () => edit(field, color.value);
              row.append(color);
              list.append(row);
              continue;
            }
          }
          if (typeof rule.minimum !== "number" || typeof rule.maximum !== "number") continue;
          const path = name + "." + key;
          const defaultValue = key === "years" ? 35 : key === "cm" ? 175 : Math.max(0, rule.minimum);
          range(key === "cm" ? "Height (cm)" : title(key), rule.minimum, rule.maximum,
            key === "years" || key === "cm" ? 1 : .001, get(spec, path) ?? defaultValue, v => edit(path, v));
        }
      }
    }
  }

  function draw() {
    list.replaceChildren();
    list.scrollTop = 0;
    delete list.dataset.gallery;
    list.dataset.mode = page;
    tabs.set(page, category.value);
    if (page === "library") gallery(category.value);
    else if (page === "live") live(category.value);
    else sliders(category.value);
  }
  function select(mode: string, section?: string) {
    page = mode;
    for (const btn of modes) btn.setAttribute("aria-pressed", String(btn.dataset.studio === mode));
    const choices = page === "library" ? library : page === "live" ? liveGroups : recipe;
    category.replaceChildren();
    for (const [key, label] of Object.entries(choices)) {
      if (key.includes("faceHair") && gender !== "male") continue;
      category.add(new Option(typeof label === "string" ? label : key, key));
    }
    if (page === "live" && finishes.length) category.add(new Option("Material finishes", "finishes"));
    const desired = section ?? tabs.get(page);
    if (desired && [...category.options].some(o => o.value === desired)) category.value = desired;
    draw();
  }
  for (const btn of modes) btn.onclick = () => select(btn.dataset.studio!);
  category.onchange = draw;
  document.getElementById("avara-expression")!.addEventListener("input", () => {
    if (page === "live") draw();
  });
  select(page);
  fetch("/api/avara/catalog", { cache: "no-store" }).then(async res => {
    if (!res.ok) throw new Error();
    const data = await res.json();
    items = data.items;
    palette = data.naming;
    for (const item of palette?.themes ?? []) theme.add(new Option(item.title, item.title));
    if (!$("names").hidden) showNames();
  }).catch(() => { status.textContent = "The local catalogue is unavailable."; })
    .finally(() => {
      loaded = true;
      if (page === "library") draw();
      const grid = $("floating");
      if (grid.dataset.gallery) gallery(grid.dataset.gallery, grid, $("floating-hint"));
    });

  return {
    edit, browStyles,
    floating(key?: string) {
      const grid = $("floating");
      grid.parentElement!.hidden = !key;
      if (key) {
        gallery(key, grid, $("floating-hint"));
        grid.scrollTop = 0;
      } else {
        delete grid.dataset.gallery;
        grid.replaceChildren();
      }
    },
    browse(section: string) {
      if (section in library) select("library", section);
    },
    sync(refresh = false) {
      const spec = getSpec();
      if (gender !== spec.gender || refresh) { gender = spec.gender; select(page); }
      name.value = spec.name === "AVARA human" ? "" : spec.name;
      const hex = get(spec, "eyes.irisColor");
      iris.value = hex ?? "#795130";
      if (lastIris !== hex) { tint?.update(hex === originalIris ? undefined : hex); lastIris = hex; }
      for (const grid of [list, $("floating")]) {
        const key = grid.dataset.gallery;
        if (!key || ["expression", "pose"].includes(key)) continue;
        for (const btn of grid.querySelectorAll<HTMLButtonElement>("[data-item]"))
          btn.setAttribute("aria-pressed", String(btn.dataset.item === get(spec, key)));
      }
      for (const select of document.querySelectorAll<HTMLSelectElement>("[data-brow-set]"))
        select.value = get(spec, "hair.eyebrows.style") ?? "";
      for (const input of document.querySelectorAll<HTMLInputElement>("#avara-feature [data-shape]")) {
        if (document.activeElement !== input) input.valueAsNumber = get(spec, "face." + input.dataset.shape) ?? 0;
      }
      const floatIris = document.querySelector<HTMLInputElement>("#avara-iris");
      if (floatIris) floatIris.value = iris.value;
    },
    attach(head?: TalkingHead) {
      tint?.dispose();
      finishes.forEach(item => item.reset());
      finishes = head ? previewMaterials(head) : [];
      preview = head;
      tint = head ? previewIris(head) : undefined;
      originalIris = lastIris = head ? get(getSpec(), "eyes.irisColor") : undefined;
      status.textContent = "";
      $("names").hidden = true;
      $("namer").setAttribute("aria-expanded", "false");
      if (page === "live") select("live");
    },
  };
}
