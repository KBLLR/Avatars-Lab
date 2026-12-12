import {
  Activity, ArrowUpRight, AudioLines, AudioWaveform, Cpu, Film, Grid3X3,
  Hand, Info, MessagesSquare, MicVocal, ScanFace, Settings, SlidersHorizontal,
  UserPlus, Video, createElement,
} from "lucide";
import { AVATAR_LAB_CASES, AVATAR_LAB_GALLERIES } from "./registry";

const labIcons = {
  Activity, ArrowUpRight, AudioLines, AudioWaveform, Cpu, Film, Grid3X3,
  Hand, Info, MessagesSquare, MicVocal, ScanFace, Settings, SlidersHorizontal, UserPlus, Video,
};

export function mountLabRail() {
  const rail = document.getElementById("lab-rail");
  if (!rail) return;

  const currentPath = window.location.pathname;
  const gallery = AVATAR_LAB_GALLERIES.find((item) => item.href === currentPath);
  const parent = AVATAR_LAB_CASES.find((item) => item.id === gallery?.caseId);
  const parentLink = document.querySelector<HTMLAnchorElement>("[data-lab-parent]");
  if (parent && parentLink) {
    parentLink.href = parent.href;
    parentLink.textContent = parent.title;
    parentLink.setAttribute("aria-label", `Back to ${parent.title}`);
  }
  const link = ({ href, title, code, icon }: { href: string; title: string; code: string; icon: string }) => {
    const current = currentPath === href ? "page" : parent?.href === href ? "location" : null;
    return `
      <a class="lab-rail__link" href="${href}" title="${title}" aria-label="${title}"${current ? ` aria-current="${current}"` : ""}>
        <i data-lab-icon="${icon}" aria-hidden="true"></i><span aria-hidden="true">${code}</span>
      </a>`;
  };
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

if (document.body.hasAttribute("data-avatar-labs-case-frame")) mountLabRail();
