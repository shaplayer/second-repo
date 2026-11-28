import { CATEGORIES } from "@/lib/plain";

const pages: Record<string, string> = {
  "/": "Home", "/news": "News", "/picks": "Picks", "/advertise": "For public companies",
  "/health-check": "Health check", "/search": "Search", "/privacy": "Privacy",
  "/terms": "Terms", "/disclaimer": "Disclaimer", "/sms-terms": "SMS terms",
};

export function publicPage(path: string): { path: string; title: string } | null {
  if (Object.hasOwn(pages, path)) return { path, title: pages[path] };
  if (/^\/stock\/(?:[A-Za-z0-9]{1,10}(?:[.-][A-Za-z0-9]{1,5})?)$/.test(path)) return { path, title: "Stock" };
  if (/^\/filing\/\d{10}-\d{2}-\d{6}$/.test(path)) return { path, title: "Filing" };
  if (/^\/release\/\d{1,18}$/.test(path)) return { path, title: "Press release" };
  return null;
}

const eventFields = {
  signup_requested: { placement: ["home", "news", "picks", "stock", "item", "feed"], list: ["picks", "company", "both"] },
  follow_requested: { placement: ["stock", "feed"] },
  feed_filter_changed: { category: ["all", ...CATEGORIES] },
  feed_more_clicked: {},
  summary_opened: { kind: ["filing", "release"] },
  original_clicked: { kind: ["filing", "release"], source: ["sec", "other"] },
  share_link_copied: { kind: ["stock", "filing", "release", "pick"] },
  inquiry_submitted: {},
} as const;

export type AnalyticsEvent =
  | { name: "signup_requested"; data: { placement: "home" | "news" | "picks" | "stock" | "item" | "feed"; list: "picks" | "company" | "both" } }
  | { name: "follow_requested"; data: { placement: "stock" | "feed" } }
  | { name: "feed_filter_changed"; data: { category: "all" | (typeof CATEGORIES)[number] } }
  | { name: "feed_more_clicked" | "inquiry_submitted"; data?: never }
  | { name: "summary_opened"; data: { kind: "filing" | "release" } }
  | { name: "original_clicked"; data: { kind: "filing" | "release"; source: "sec" | "other" } }
  | { name: "share_link_copied"; data: { kind: "stock" | "filing" | "release" | "pick" } };

export function sanitizePayload(type: string, payload: Record<string, unknown>, path: string, website: string, origin: string): Record<string, unknown> | null {
  const page = publicPage(path);
  if (type !== "event" || !page || payload.website !== website || typeof payload.url !== "string"
    || payload.id !== undefined || payload.salt !== undefined) return null;
  let url: URL;
  try {
    url = new URL(payload.url, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.pathname !== path) return null;
  const safe: Record<string, unknown> = { website, hostname: url.hostname, url: page.path, title: page.title };
  if (payload.name === undefined && payload.data === undefined) return safe;
  if (typeof payload.name !== "string" || !Object.hasOwn(eventFields, payload.name)) return null;
  const fields: Record<string, readonly string[]> = eventFields[payload.name as keyof typeof eventFields];
  if (payload.data !== undefined && (typeof payload.data !== "object" || payload.data === null || Array.isArray(payload.data))) return null;
  const input = (payload.data ?? {}) as Record<string, unknown>;
  const data: Record<string, string> = {};
  for (const [key, choices] of Object.entries(fields)) {
    const value = input[key];
    if (typeof value !== "string" || !choices.includes(value)) return null;
    data[key] = value;
  }
  safe.name = payload.name;
  if (Object.keys(data).length) safe.data = data;
  return safe;
}
