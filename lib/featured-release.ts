/**
 * The sponsored release shown on the homepage. Section 17(b) requires who paid, how much and in what
 * form, so `paidBy` is not optional. It stops showing at `endsAt`; set FEATURED to null to end it sooner.
 */
export interface FeaturedRelease {
  ticker: string;
  date: string;
  headline: string;
  summary: string;
  pageUrl: string;
  releaseUrl: string;
  disclosureUrl: string;
  image: string;
  paidBy: string;
  endsAt: string;
}

const FEATURED: FeaturedRelease | null = {
  ticker: "GORO",
  date: "Dec 21, 2026",
  headline: "Goldgroup drills 12.82 meters at 4.04 g/t gold",
  summary: "The top result of six highlighted holes at its San Francisco Gold Project in Mexico, where it is studying a production restart.",
  pageUrl: "/goro/drill-results/",
  releaseUrl: "https://finance.yahoo.com/markets/commodities/articles/goldgroup-intersects-12-82-meters-213000265.html",
  disclosureUrl: "/goro/drill-results/#disclosure",
  image: "/featured/goro-core.webp",
  paidBy: "Paid for by Relqo Media LLC, which was paid by Goldgroup Mining Inc.: $60,000 cash for our GORO campaign. BigStocks holds no shares. Not investment advice.",
  endsAt: "2027-01-02T05:00:00Z", // end of January 1, 2027, Eastern time
};

export function featuredRelease(now = Date.now(), release = FEATURED): FeaturedRelease | null {
  return release && now < Date.parse(release.endsAt) ? release : null;
}
