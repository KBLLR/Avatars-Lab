import {
  Activity, ArrowUpRight, AudioLines, AudioWaveform, Cpu, Film, Grid3X3,
  Hand, Info, MessagesSquare, MicVocal, ScanFace, Settings, SlidersHorizontal,
  Video, createElement,
} from "lucide";
import { AVATAR_LAB_CASES } from "./registry";

const labIcons = {
  Activity, ArrowUpRight, AudioLines, AudioWaveform, Cpu, Film, Grid3X3,
  Hand, Info, MessagesSquare, MicVocal, ScanFace, Settings, SlidersHorizontal, Video,
};

export function mountLabRail() {
  const rail = document.getElementById("lab-rail");
  if (!rail) return;

  const currentPath = window.location.pathname;
  const link = ({ href, title, code, icon }: { href: string; title: string; code: string; icon: string }) => `
    <a class="lab-rail__link" href="${href}" title="${title}" aria-label="${title}"${currentPath === href ? ' aria-current="page"' : ""}>
      <i data-lab-icon="${icon}" aria-hidden="true"></i><span aria-hidden="true">${code}</span>
    </a>`;
  rail.innerHTML = `
    ${link({ href: "/", title: "All Avatar Labs cases", code: "LAB", icon: "Grid3X3" })}
    <div class="lab-rail__cases">${AVATAR_LAB_CASES.map(link).join("")}</div>
    <div class="lab-rail__utilities">
      ${link({ href: "/info.html", title: "Info", code: "INFO", icon: "Info" })}
      ${link({ href: "/settings.html", title: "Settings", code: "SET", icon: "Settings" })}
    </div>`;
  for (const marker of document.querySelectorAll<HTMLElement>("[data-lab-icon]")) {
    const icon = labIcons[marker.dataset.labIcon as keyof typeof labIcons];
    if (icon) marker.replaceWith(createElement(icon, { "stroke-width": 1.5, "aria-hidden": "true" }));
  }
}

if (document.body.dataset.avatarLabsCaseFrame === "audio2face") mountLabRail();
