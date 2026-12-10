export const SPEECH_FORMATS = {
  conversation: { heading: "Transcript", direction: "", opening: "", next: "", closing: "", sections: [] },
  academic: {
    heading: "Lesson dialogue",
    direction: "Speaker A teaches and Speaker B tests their understanding. Define a concept, give a concrete example, then invite a check or qualification. Distinguish evidence from interpretation.",
    opening: "Start by defining the central concept in plain language.",
    next: "Build directly on the last line by explaining, asking for clarification, or checking understanding.",
    closing: "Leave the listener with one transferable takeaway.",
    sections: ["Instructor", "Learner"],
  },
  debate: {
    heading: "Debate transcript",
    direction: "Speaker A makes the case for the proposition and Speaker B challenges it. Address the last claim directly with a reason, counterexample, or concession. Challenge the claim and respect the person.",
    opening: "State the proposition you support and give one concrete reason.",
    next: "Answer the last claim with a reason, counterexample, or concession before introducing a new argument.",
    closing: "Identify the main point of disagreement or a genuine concession.",
    sections: ["Case for the proposition", "Challenge and rebuttal"],
  },
  discussion: {
    heading: "Discussion transcript",
    direction: "Each speaker represents their own position. Use nonviolent communication: describe observable facts, explain the need behind your view, and make a concrete request. Acknowledge the other view fairly. Disagree with ideas without attacking people or forcing agreement.",
    opening: "State your own position and one reason it matters.",
    next: "Acknowledge the last point, then explain a remaining disagreement or propose a shared next step.",
    closing: "Name genuine common ground and any unresolved difference.",
    sections: ["First position", "Second position"],
  },
  critique: {
    heading: "Critique dialogue",
    direction: "Speaker A describes the work or choice under review and Speaker B tests it against a specific criterion. Ground each criticism in an observation and propose an actionable revision or way to test it.",
    opening: "Name the work and one specific choice you want reviewed.",
    next: "Respond to the last observation with a criterion, a concrete revision, or a way to test it.",
    closing: "Name the highest-priority revision and its reason.",
    sections: ["Presenter", "Reviewer"],
  },
  informational: {
    heading: "Briefing transcript",
    direction: "Speaker A briefs and Speaker B clarifies. Lead with the most relevant fact, then explain its context and practical implication. Separate confirmed information from uncertainty.",
    opening: "Lead with the most useful fact or practical information for the listener.",
    next: "Respond with a relevant clarification, fact, implication, or uncertainty.",
    closing: "State the key fact or practical implication in one line.",
    sections: ["Briefing", "Questions and clarification"],
  },
} as const;

export type SpeechFormat = keyof typeof SPEECH_FORMATS;
export type SpeechCue = { position: "A" | "B"; speaker: string; text: string; startMs: number; endMs: number };
export type SpeechSource = { title: string; url: string; snippet: string; provider: string; date?: string };

export function speechFormat(value: string): SpeechFormat {
  return Object.hasOwn(SPEECH_FORMATS, value) ? value as SpeechFormat : "conversation";
}

function timestamp(ms: number) {
  const total = Math.max(0, Math.round(ms));
  const part = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${part(Math.floor(total / 3600000))}:${part(Math.floor(total / 60000) % 60)}:${part(Math.floor(total / 1000) % 60)}.${part(total % 1000, 3)}`;
}

export function subtitleFile(cues: readonly SpeechCue[]) {
  return "WEBVTT\n\n" + cues.map((cue, index) => {
    const text = `${cue.speaker}: ${cue.text}`.replace(/[\r\n]/g, " ")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `${index + 1}\n${timestamp(cue.startMs)} --> ${timestamp(Math.max(cue.endMs, cue.startMs + 1))}\n${text}\n`;
  }).join("\n");
}

const markdownText = (value: string) => value.replace(/[\r\n]/g, " ")
  .replace(/[\\`*_[\]<>|]/g, "\\$&");

export function transcriptFile(format: SpeechFormat, topic: string, cues: readonly SpeechCue[], sources: readonly SpeechSource[]) {
  const config = SPEECH_FORMATS[format];
  const lines = (entries: readonly SpeechCue[]) => entries.flatMap((cue) => [
    `**${markdownText(cue.speaker)}** · ${timestamp(cue.startMs)}`, "", markdownText(cue.text), "",
  ]);
  const transcript = config.sections.length
    ? config.sections.flatMap((label, index) => {
      const entries = cues.filter(({ position }) => position === (index === 0 ? "A" : "B"));
      return entries.length ? [`## ${label}`, "", ...lines(entries)] : [];
    })
    : lines(cues);
  return [
    `# ${config.heading}`, "", `**Topic** ${markdownText(topic)}`, "",
    ...transcript,
    ...(sources.length ? [
      "## Sources supplied to the session", "",
      ...sources.map((source) => `- [${markdownText(source.title)}](<${source.url}>) · ${markdownText(source.provider)}${source.date ? ` · ${markdownText(source.date)}` : ""}`),
      "",
    ] : []),
  ].join("\n");
}
