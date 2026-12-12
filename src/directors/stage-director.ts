/**
 * Stage Director
 * Designs lighting and stage ambience based on performance plan
 */

import { BaseDirector, DirectorOptions } from "./base-director";
import { STAGE_ACTIONS_COMPACT, InputSection, DirectorPlan, LIGHT_PRESETS } from "./types";

export interface StageDirectorContext {
  performancePlan: DirectorPlan;
  brief?: string;
  environments?: string[];
}

export class StageDirector extends BaseDirector {
  constructor(options: DirectorOptions) {
    super("stage", options);
  }

  protected buildPrompt(
    sections: InputSection[],
    durationMs: number,
    context?: StageDirectorContext
  ): string {
    const performancePlan = context?.performancePlan;

    // Build compact sections with performance context
    const compactSections = sections.map((section, index) => {
      const perfSection = performancePlan?.sections[index];
      return {
        i: index + 1,
        s: section.start_ms,
        e: section.end_ms,
        t: section.text.slice(0, 150),
        role: perfSection?.role || "solo",
        mood: perfSection?.mood || "neutral"
      };
    });

    return `STAGE DIRECTOR for avatar music video.

TASK: Design a complete stage cue that enhances the performance: motivated lighting, environment, procedural backdrop, particles, and optional physics.

CONSTRAINTS:
- Keep EXACT section count (${sections.length}) and timing bounds
- DO NOT change role or mood - focus on stagecraft
- Match light direction, contrast, color, atmosphere, and practical effects to section emotion and energy
- Use physically motivated key/fill/rim or silhouette logic; do not flood the stage with one flat color
- Use stage particles and physics only when the musical evidence justifies them
- Use at most one lighting, one environment, and one atmosphere action per section
- thoughts_summary: ≤40 words, speakable, NO chain-of-thought

LIGHT PRESETS: ${LIGHT_PRESETS.join(", ")}
- neon: vibrant, energetic, pink/cyan
- noir: moody, dramatic, high contrast
- sunset: warm, romantic, golden
- frost: cool, ethereal, blue-white
- crimson: intense, passionate, red

SHOW BRIEF: ${context?.brief || "Use the supplied performance plan."}
ENVIRONMENT PRESETS: ${context?.environments?.join(", ") || "studio, outdoor, neon-city, void, transparent, sunset-gradient"}
- Use 'set_environment(preset: "name")' to change background.
- Use an exact listed preset, and hold it across adjacent sections unless the brief calls for a scene change.

LIGHTING GRAMMAR:
- low arousal / intimate: soft key, restrained fill, slow transitions
- tension / fear: negative fill, edge separation, practical backlight
- high arousal / climax: moving key direction, saturated accents, beat-reactive intensity
- preserve faces unless silhouette is an intentional story beat

STAGE ACTIONS:
${STAGE_ACTIONS_COMPACT.join("\n")}

${this.buildSchemaInstruction().replace(/mood.*\|.*angry/g, 'light: "neon" | "noir" | "sunset" | "frost" | "crimson"')}

Note: In your output, include "light" instead of "mood" for each section.

${this.buildStylePrompt()}
SEED: ${this.seed}
DURATION: ${Math.round(durationMs)}ms

PERFORMANCE CONTEXT:
${JSON.stringify(compactSections, null, 1)}`;
  }

  /** Stage plans include lighting, environment, and atmosphere cues per section. */
  protected estimateMaxTokens(sectionCount: number): number {
    const baseTokens = 1000;
    const perSectionTokens = 260;
    return Math.min(baseTokens + sectionCount * perSectionTokens, 4096);
  }
}
