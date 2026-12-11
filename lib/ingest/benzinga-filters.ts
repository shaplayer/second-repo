import { franc, francAll } from "franc";
import { htmlToText } from "../sec/text";
import { isLawFirmNotice } from "./rss";

type HeadlineRejection = "law-firm-notice" | "buy-sell" | "market-move";
type LanguageRejection = "language-other" | "language-unknown";


const BUY_SELL = /\b(?:buy|sell)\b/i; // Matches headlines containing "buy" or "sell" indicating potential buy/sell recommendations

// Matches headlines indicating significant market movements, either after mentioning the subject (stocks, shares, trading, sectors) or before it.
const MARKET_MOVE_AFTER_SUBJECT = /\b(?:stocks?|shares?|trading|sectors?)\b.{0,80}\b(?:rises?|rose|rising|falls?|fell|falling|jumps?|jumped|jumping|surges?|surged|surging|plunges?|plunged|plunging|sliding|slides?|slid|drops?|dropped|dropping|lower|higher|gains?|gained|gaining|losses?|soars?|soared|soaring|sinks?|sank|sinking|outperforms?|underperforms?)\b/i;

// Matches headlines indicating significant market movements before mentioning the subject (stocks, shares, trading, sectors).
const MARKET_MOVE_BEFORE_SUBJECT = /\b(?:rises?|rose|rising|falls?|fell|falling|jumps?|jumped|surges?|surged|plunges?|plunged|slides?|slid|drops?|dropped|sinks?|sank|outperforms?|underperforms?)\b.{0,80}\b(?:stocks?|shares?|trading|sectors?)\b/i;

export function benzingaHeadlineRejection(title: string): HeadlineRejection | null {
  if (isLawFirmNotice(title)) return "law-firm-notice";
  if (BUY_SELL.test(title)) return "buy-sell";
  if (MARKET_MOVE_AFTER_SUBJECT.test(title) || MARKET_MOVE_BEFORE_SUBJECT.test(title)) return "market-move";
  return null;
}

export function benzingaLanguageRejection(title: string, body: string): LanguageRejection | null {
  const titleLanguages = francAll(htmlToText(title), { minLength: 20 });
  const bodyLanguage = franc(body, { minLength: 80 });
  if (titleLanguages[0][0] === "und" || bodyLanguage === "und") return "language-unknown";
  // Headlines are short enough that English can score close to the winning language without ranking first.
  const englishTitle = (titleLanguages.find(([language]) => language === "eng")?.[1] ?? 0) >= 0.85;
  return englishTitle && bodyLanguage === "eng" ? null : "language-other";
}
