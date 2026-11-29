import { AVATAR_LAB_CASES } from "./cases/registry";
import { COREX_GATEWAY_URL, corexClient } from "./runtime/corex-client";
import { mountLabRail } from "./cases/lab-shell";
import "./styles/lab-design-shell.css";

const caseGrid = document.querySelector<HTMLElement>("#case-grid");
const count = document.querySelector<HTMLElement>("#case-count");
const gatewayState = document.querySelector<HTMLElement>("#gateway-state");
const rendererState = document.querySelector<HTMLElement>("#renderer-state");

const stageCases = new Set(["engine-lab", "mocap-lab", "stage", "dance-studio", "gestures-lab"]);
const groups = [
  { id: "facial", title: "Speech & faces", cases: AVATAR_LAB_CASES.filter((item) => !stageCases.has(item.id)) },
  { id: "stage", title: "Stage & motion", cases: AVATAR_LAB_CASES.filter((item) => stageCases.has(item.id)) },
];

if (caseGrid) {
  caseGrid.innerHTML = groups.map((group) => `
    <section class="lab-directory__group" aria-labelledby="harness-group-${group.id}">
      <h2 id="harness-group-${group.id}">${group.title}</h2>
      <div class="lab-directory__list">
        ${group.cases.map((item) => `
          <a class="case-tile" href="${item.href}" data-case-id="${item.id}">
            <span class="case-tile__icon"><i data-lab-icon="${item.icon}" aria-hidden="true"></i></span>
            <span class="case-tile__details">
              <span class="case-tile__identity"><span>${item.code}</span><strong>${item.title}</strong></span>
              <span class="case-tile__description">${item.description}</span>
              <span class="case-tile__runtime">${item.renderer} &middot; ${item.services.join(" + ") || "browser"}</span>
            </span>
            <span class="case-tile__state">
              <span class="lab-badge lab-badge--${item.status}">${item.status}</span>
              <i data-lab-icon="ArrowUpRight" aria-hidden="true"></i>
            </span>
          </a>`).join("")}
      </div>
    </section>`).join("");
}

if (count) count.textContent = `${AVATAR_LAB_CASES.length} harnesses`;
mountLabRail();

const launcherResult = {
  ready: true,
  gateway: "checking",
  renderer: "gpu" in navigator ? "webgpu" : "webgl-fallback",
  cases: AVATAR_LAB_CASES.length,
  errors: [] as string[],
};
(window as Window & { __avatarLabsLauncherResult?: typeof launcherResult })
  .__avatarLabsLauncherResult = launcherResult;

if (rendererState) rendererState.textContent = launcherResult.renderer === "webgpu" ? "WebGPU available" : "WebGL fallback";

const controller = new AbortController();
const healthTimeout = window.setTimeout(() => controller.abort(), 7000);
corexClient.health(controller.signal).then((health) => {
  launcherResult.gateway = health.status || "online";
  if (gatewayState) {
    gatewayState.textContent = "Gateway online";
    gatewayState.title = COREX_GATEWAY_URL;
    gatewayState.dataset.state = "online";
  }
}).catch((error: unknown) => {
  launcherResult.gateway = "offline";
  launcherResult.errors.push(error instanceof Error ? error.message : String(error));
  if (gatewayState) {
    gatewayState.textContent = "Gateway unreachable";
    gatewayState.title = COREX_GATEWAY_URL;
    gatewayState.dataset.state = "offline";
  }
}).finally(() => window.clearTimeout(healthTimeout));
