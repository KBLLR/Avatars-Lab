export type SpokenTurn = { speaker: string; text: string };

const closingPattern = /^(?:goodbye|see you (?:later|soon|next time)|until next time)\b|\b(?:that concludes our (?:chat|conversation)|(?:wrap(?:ped|s)?|clos(?:e|es|ed)|end(?:ed|s)?) (?:up |out )?(?:our|this|the) (?:chat|conversation|discussion)|we (?:just )?wrapped (?:this )?up|we (?:just )?ended on (?:a|that)\b)\b/iu;
const words = (value: string) => value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const REPEATED_PHRASE_WORDS = 5;
const commonWords = new Set("a about an and are as at be but can for from had has have i in is it its me of on one or so than that the their them then there this to us was we will with would you your".split(" "));
const contentWords = (tokens: string[]) => new Set(tokens.filter((word) => word.length > 2 && !commonWords.has(word)));

function stripOuterQuotes(text: string) {
  return text.replace(/^(?:"([^]*)"|“([^]*)”)$/u, "$1$2").trim();
}

const commitmentLead = /^(?:let['’]s |(?:i|we)(?:['’]ll| will) |(?:i|we) (?=(?:use|choose|move|test|set up)\b))/iu;
const proposalLead = /^(?:(?:how about|what (?:about|if)|i suggest)\s+(?:(?:i|we)\s+)?|(?:i|we) (?:could|can|should) )/iu;
const acknowledgement = /^(?:okay|yes|i agree|agreed|that works)[,.! ]+/iu;
const objection = /\b(?:but|unless|however|rather|swap|replace|not|don['’]t|won['’]t|if|or|pero|aunque|en vez de)\b/iu;
const actionLead = /^(set up|use|choose|move to|unlock|open|grab|bring|test|check|run|show|send|post|start|hold|meet|reserve|book)\s+(.+)$/u;
const actionAliases: Readonly<Record<string, string>> = { choose: "use", check: "test" };
const planWords = (text: string) => words(text).filter((word) => !["a", "an", "the"].includes(word)).join(" ");

function readPlan(text: string) {
  const actionMatch = text.toLowerCase().replace(/[.!?]+$/u, "").match(actionLead);
  if (!actionMatch || objection.test(text) || /\binstead\b/iu.test(text)) return null;
  const [, action, body] = actionMatch;
  const purposeMatch = /\s+(?:to|and)\s+(show|set up|start|run|screen)\s+/u.exec(body);
  const target = purposeMatch ? body.slice(0, purposeMatch.index) : body;
  const purpose = purposeMatch ? body.slice(purposeMatch.index + purposeMatch[0].length) : "";
  return {
    action: actionAliases[action] ?? action,
    target: planWords(target.replace(/\s+(?:right )?now$/u, "")),
    purpose: planWords(purpose.replace(/\s+(?:right )?now$/u, "")),
    purposeAction: purposeMatch?.[1] === "screen" ? "show" : purposeMatch?.[1],
  };
}

export function settlesProposal(proposal: SpokenTurn, reply: SpokenTurn) {
  if (proposal.speaker === reply.speaker || /[?？]$/u.test(reply.text)) return false;
  const proposedText = proposal.text.replace(acknowledgement, "");
  const committedText = reply.text.replace(acknowledgement, "");
  const proposalPrefix = proposedText.match(proposalLead) ?? proposedText.match(commitmentLead);
  const commitmentPrefix = committedText.match(commitmentLead);
  if (!proposalPrefix || !commitmentPrefix) return false;

  const proposed = readPlan(proposedText.slice(proposalPrefix[0].length).replace(/\s+instead(?=\s+to\b|[.!?]?$)/iu, ""));
  const committed = readPlan(committedText.slice(commitmentPrefix[0].length));
  if (!proposed || !committed || !proposed.target || proposed.purpose !== committed.purpose) return false;

  if (proposed.action === "move to" && ["unlock", "open"].includes(committed.action)) {
    // Opening the entrance is a commitment to make the named venue available.
    return !proposed.purpose &&
      committed.target.replace(/ (?:door|entrance)(?: before .+)?$/u, "") === proposed.target;
  }

  if (proposed.target !== committed.target) return false;
  if (proposed.action === committed.action) return proposed.purposeAction === committed.purposeAction;
  return proposed.action === "use" && ["grab", "bring", "set up"].includes(committed.action) &&
    (proposed.purposeAction === "show" || proposed.purposeAction === "run") &&
    (committed.purposeAction === "set up" || committed.purposeAction === "start");
}

function isRepeated(text: string, history: readonly SpokenTurn[]) {
  const tokens = words(text);
  const phrase = ` ${tokens.join(" ")} `;
  const terms = contentWords(tokens);
  return history.some(({ text: previous }) => {
    const prior = words(previous);
    const older = ` ${prior.join(" ")} `;
    if (phrase === older) return true;
    for (let index = 0; index <= tokens.length - REPEATED_PHRASE_WORDS; index++) {
      if (older.includes(` ${tokens.slice(index, index + REPEATED_PHRASE_WORDS).join(" ")} `)) return true;
    }
    const shared = [...contentWords(prior)].filter((term) => terms.has(term)).length;
    return shared >= 4 && shared / terms.size >= 0.75;
  });
}

export function readSpokenTurn(
  reply: string,
  { speaker, listener, history }: { speaker: string; listener: string | null; history: readonly SpokenTurn[] },
  { finalTurn, allowEnding, freeform = false, protectPosition = false, casual = false }: { finalTurn: boolean; allowEnding: boolean; freeform?: boolean; protectPosition?: boolean; casual?: boolean },
) {
  const line = stripOuterQuotes(reply);
  const openingMarker = /^END\s*:\s*/iu;
  const trailingMarker = /\s+END[.!:]?$/u;
  const explicitEnd = openingMarker.test(line) || trailingMarker.test(line);
  const clean = stripOuterQuotes(line.replace(openingMarker, "").replace(trailingMarker, ""));
  const text = casual ? clean.replace(/^fair(?: point| enough)?(?:[.!,:—–-]+\s*|$)/iu, "").trim() : clean;
  if (protectPosition) {
    const previous = history.at(-1);
    if (previous?.speaker === listener) {
      const currentWords = words(text);
      const priorWords = words(previous.text);
      const currentTerms = contentWords(currentWords);
      const priorTerms = contentWords(priorWords);
      const shared = [...currentTerms].filter(term => priorTerms.has(term)).length;
      if (currentWords.join(" ") === priorWords.join(" ") || (shared >= 4 && shared / currentTerms.size >= 0.85)) {
        return { issue: "That echoes the listener’s position. Acknowledge one concern, then defend your own assigned position with a different reason." } as const;
      }
    }
  }
  if (freeform) {
    const spoken = text.replace(/\s+/gu, " ").trim();
    const wordLimit = casual ? 26 : 40;
    const characterLimit = casual ? 190 : 280;
    if (spoken.length > characterLimit || spoken.split(/\s+/u).length > wordLimit) {
      return { issue: `That turn is too long. Give a brief reaction and one point in at most ${casual ? 20 : 28} words.` } as const;
    }
    return spoken
      ? { text: spoken, end: allowEnding && (explicitEnd || closingPattern.test(spoken)) } as const
      : { issue: "Give the listener a spoken reply." } as const;
  }
  if (/\bEND\s*:/u.test(text)) {
    return { issue: "Write just one line. Keep the closing marker at the beginning." } as const;
  }
  if (!text || text.length > 240 || /[\r\n]/u.test(text) || text.split(/\s+/u).length > 24) {
    return { issue: "Use a single short spoken line, no more than 18 words." } as const;
  }
  const name = (label: string) => words(label.replace(/\s*\([^)]*\)$/u, "")).join(" ");
  const self = name(speaker);
  const label = text.match(/^([^:]+):/u)?.[1];
  if ((self && ` ${words(text).join(" ")} `.includes(` ${self} `)) ||
      (label && listener && name(label) === name(listener))) {
    return { issue: "Stay in your assigned role. Speak in first person, without saying your name." } as const;
  }
  if (isRepeated(text, history)) {
    return { issue: "That repeats a recent line. Add a different concrete point or give one final takeaway.", repeated: true } as const;
  }
  const end = explicitEnd || closingPattern.test(text);
  if (end && !allowEnding) {
    return { issue: "Continue the conversation with a new point or question. Leave out farewells and ending markers." } as const;
  }
  if ((end || finalTurn) && /[?？]$/u.test(text)) {
    return { issue: "Close with one concrete takeaway, without asking another question." } as const;
  }
  return { text, end } as const;
}
