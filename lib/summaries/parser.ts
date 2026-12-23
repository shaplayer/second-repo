import type { SummaryOutput } from "./common";
import { clean, SCHEMA, SummaryRefused } from "./common";

type SummaryContent = Pick<SummaryOutput, "oneSentence" | "bullets" | "tone" | "importance">;
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

/** Checks and tidies what the model returned. Throws SummaryRefused when it cannot be shown. */
export function parseSummaryJSON(textcontent: string): SummaryContent {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(textcontent);
  } catch {
    throw new SummaryRefused("The summary came back in a form that could not be read.");
  }
  const oneSentence = clean(raw.one_sentence, 400);
  console.log(oneSentence);
  const bullets = (Array.isArray(raw.bullets) ? raw.bullets : []).map((b) => clean(b, 300)).filter(Boolean).slice(0, 4);
  const tone = (SCHEMA.properties.tone.enum as readonly string[]).includes(String(raw.tone)) ? (raw.tone as SummaryOutput["tone"]) : "Routine";
  const importance = (SCHEMA.properties.importance.enum as readonly string[]).includes(String(raw.importance))
    ? (raw.importance as SummaryOutput["importance"])
    : "Medium";
  if (!oneSentence) throw new SummaryRefused("The summary came back empty.");
  // The site never gives advice. A summary that slips into it is not shown.
  if (/\b(you should|we recommend|investors should)\b[^.]{0,40}\b(buy|sell|hold)\b/i.test(`${oneSentence} ${bullets.join(" ")}`)) {
    throw new SummaryRefused("The summary read like advice, so it was not kept.");
  }
  return { oneSentence, bullets, tone, importance };
}

export function parseOpenRouterSummaryJSON(textcontent: string): SummaryContent {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(textcontent);
  } catch {
    throw new SummaryRefused("The summary came back in a form that could not be read.");
  }
  const oneSentence = clean(raw.one_sentence, 400);
  const bullets = (Array.isArray(raw.bullets) ? raw.bullets : []).map((b) => clean(b, 300)).filter(Boolean).slice(0, 4);
  const tone = (SCHEMA.properties.tone.enum as readonly string[]).includes(String(raw.tone)) ? (raw.tone as SummaryOutput["tone"]) : "Routine";
  const importance = (SCHEMA.properties.importance.enum as readonly string[]).includes(String(raw.importance))
    ? (raw.importance as SummaryOutput["importance"])
    : "Medium";
  if (!oneSentence) throw new SummaryRefused("The summary came back empty.");
  return { oneSentence, bullets, tone, importance };
}

export function parseCompatibleSummary(textcontent: string): SummaryContent {
  if (textcontent.trimStart().startsWith("{")) return parseSummaryJSON(textcontent);

  const text = textcontent
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      const heading = trimmed.replace(/^#{1,6}\s*/, "").replace(/^\*\*(.*?)\*\*$/, "$1").replace(/^__(.*?)__$/, "$1").trim();
      return !(
        !trimmed ||
        /^#{1,6}\s/.test(trimmed) ||
        /^\*\*[^*]+\*\*$/.test(trimmed) ||
        /^__[^_]+__$/.test(trimmed) ||
        /^(?:what (?:the filing|this|it) is about|what it says|key performance numbers|headline|one sentence|summary|key points|bullets?)\s*:?\s*$/i.test(heading) ||
        (/^[A-Z0-9][A-Z0-9\s&/-]{1,60}$/.test(heading) && !/[.!?]$/.test(heading))
      );
    })
    .map((line) => line.replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/, "").replace(/\*\*(.*?)\*\*/g, "$1").replace(/__(.*?)__/g, "$1").trim())
    .join(" ");
  const [oneSentence, ...bullets] = [...sentences.segment(text)]
    .map(({ segment }) => clean(segment, 300))
    .filter(Boolean);
  if (!oneSentence) throw new SummaryRefused("The summary did not contain a meaningful sentence.");

  return {
    oneSentence,
    bullets: bullets.slice(0, 4),
    tone: "Routine",
    importance: "Low",
  };
}