import Link from "next/link";
import { analyticsConfig } from "@/lib/analytics/config";
import { AnalyticsPreference } from "@/components/analytics/AnalyticsPreference";
import { legalConfig } from "@/lib/legal-config";

const LINKS = [
  { href: "/news", label: "Live news" },
  { href: "/picks", label: "Free picks" },
  { href: "/health-check", label: "Health check" },
  { href: "/advertise", label: "For public companies" },
  { href: "/disclaimer", label: "Disclaimer" },
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
];

/** The same footer on every page: where the data comes from, and that none of it is advice. */
export function Footer() {
  return (
    <footer className="border-t border-line-soft">
      <div className="wrap flex flex-col gap-2.5 pb-10 pt-6">
        <nav aria-label="Footer" className="flex flex-wrap gap-x-[22px] gap-y-1.5 text-sm font-semibold">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="text-ink-2 no-underline hover:text-ink">{l.label}</Link>
          ))}
        </nav>
        {analyticsConfig() && <AnalyticsPreference />}
        <p className="fine m-0">
          Information provided on this site is for research and educational purposes only and does not constitute any investment advice. BigStocks.com, {legalConfig.companyName} or any of its associates are not liable for any loss incurred by you from using or relying on the information you see on BigStocks.com or emailed to you by bigstocks.com.
        </p>
      </div>
    </footer>
  );
}
