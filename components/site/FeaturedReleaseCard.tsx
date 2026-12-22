import type { FeaturedRelease } from "@/lib/featured-release";

/** A paid placement on the homepage. Plain links, because the campaign pages are static files outside this app. */
export function FeaturedReleaseCard({ release }: { release: FeaturedRelease }) {
  return (
    <section aria-labelledby="home-featured" className="wrap pb-8">
      <div className="card-raised flex flex-col overflow-hidden md:flex-row">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={release.image} alt="" width={440} height={560} className="h-[92px] w-full flex-none bg-ink object-cover md:h-auto md:w-[190px]" />
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-5 md:px-8 md:py-7">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-muted">
            <span className="rounded-full bg-amber-bg px-2.5 py-[3px] text-xs font-extrabold text-amber">SPONSORED</span>
            <span><b className="text-ink">${release.ticker}</b> press release, {release.date}</span>
          </div>
          <div className="flex flex-col gap-2">
            <h2 id="home-featured" className="m-0 text-[25px] font-extrabold leading-[1.12] tracking-[-0.03em] md:text-[32px]">{release.headline}</h2>
            <p className="m-0 max-w-[58ch] text-[15px] leading-[1.55] text-ink-2 md:text-base">{release.summary}</p>
          </div>
          <div className="flex flex-col gap-2.5 md:flex-row">
            <a href={release.pageUrl} className="btn btn-lg btn-dark">See the drill results</a>
            <a href={release.releaseUrl} target="_blank" rel="noopener sponsored" className="btn btn-lg btn-outline">Read the press release</a>
          </div>
          <p className="m-0 rounded-[10px] bg-[#fffaf0] px-2.5 py-2 text-[13px] leading-normal text-amber">
            {release.paidBy} <a href={release.disclosureUrl} className="font-bold text-amber underline">Full disclosure</a>
          </p>
        </div>
      </div>
    </section>
  );
}
