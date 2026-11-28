export type AnalyticsConfig = { website: string; origin: string; hostnames: string[] };

export function analyticsConfig(): AnalyticsConfig | null {
  if (process.env.UMAMI_ENABLED !== "1") return null;
  const local = process.env.NODE_ENV !== "production" && process.env.UMAMI_LOCAL_TEST === "1";
  if (process.env.NODE_ENV !== "production" && !local) return null;
  const website = process.env.UMAMI_WEBSITE_ID ?? "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(website)) {
    console.error("Analytics is enabled but UMAMI_WEBSITE_ID is missing or invalid.");
    return null;
  }
  return local
    ? { website, origin: "http://localhost:3001", hostnames: ["localhost", "127.0.0.1"] }
    : { website, origin: "https://analytics.bigstocks.com", hostnames: ["bigstocks.com"] };
}
