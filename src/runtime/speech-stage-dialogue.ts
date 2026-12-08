export type SpokenTurn = { speaker: string; text: string };

const closingPattern = /^(?:goodbye|see you (?:later|soon|next time)|until next time)\b|\b(?:that concludes our (?:chat|conversation)|(?:wrap(?:ped|s)?|clos(?:e|es|ed)|end(?:ed|s)?) (?:up |out )?(?:our|this|the) (?:chat|conversation|discussion)|we (?:just )?wrapped (?:this )?up|we (?:just )?ended on (?:a|that)\b)\b/iu;
const words = (value: string) => value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const REPEATED_PHRASE_WORDS = 5;
const commonWords = new Set("a about an and are as at be but can for from had has have i in is it its me of on one or so than that the their them then there this to us was we will with would you your".split(" "));
const contentWords = (tokens: string[]) => new Set(tokens.filter((word) => word.length > 2 && !commonWords.has(word)));

function stripOuterQuotes(text: string) {
  return text.replace(/^(?:"([^]*)"|“([^]*)”)$/u, "$1$2").trim();
}

const commitmentLead = /^(?:okay[,. ]+|yes[,. ]+)?(?:let['’]s |(?:i|we)(?:['’]ll| will) |(?:i|we) (?:use|set|start|take|bring|keep|build|put|post|run|move|add|hold|choose|meet|place|mark) )/iu;
const proposalLead = /^(?:how about\b|what (?:about|if)\b|i suggest\b|(?:i|we) (?:could|can|should)\b)/iu;
const agreementLead = /^(?:i agree\b|agreed\b|that works\b|de acuerdo\b|estoy de acuerdo\b)/iu;
const objection = /\b(?:but|instead|unless|however|rather|swap|replace|not|don['’]t|won['’]t|pero|aunque|en vez de)\b/iu;
const genericDecisionWords = new Set("okay agree agreed shall will could should would instead about works thing time start first next let's try test decide use set make add get take bring plan ready ask help want own".split(" "));
const decisionTerms = (text: string) => new Set(
  [...contentWords(words(text))].filter((word) => !genericDecisionWords.has(word)).map((word) =>
    word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word),
);

export function settlesProposal(proposal: SpokenTurn, reply: SpokenTurn) {
  if (proposal.speaker === reply.speaker ||
      !(proposalLead.test(proposal.text) || commitmentLead.test(proposal.text)) ||
      objection.test(reply.text) || /[?？]$/u.test(reply.text)) return false;
  if (agreementLead.test(reply.text)) return true;
  if (!commitmentLead.test(reply.text)) return false;

  const proposed = decisionTerms(proposal.text);
  const committed = decisionTerms(reply.text);
  const shared = [...committed].filter((word) => proposed.has(word)).length;
  // Match a concrete part of the proposal and require an action beyond an echo.
  return shared >= 2 && shared / Math.min(proposed.size, committed.size) >= 0.4 && shared < committed.size;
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
  { finalTurn, allowEnding }: { finalTurn: boolean; allowEnding: boolean },
) {
  const line = stripOuterQuotes(reply);
  const openingMarker = /^END\s*:\s*/iu;
  const trailingMarker = /\s+END[.!:]?$/u;
  const explicitEnd = openingMarker.test(line) || trailingMarker.test(line);
  const text = stripOuterQuotes(line.replace(openingMarker, "").replace(trailingMarker, ""));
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
