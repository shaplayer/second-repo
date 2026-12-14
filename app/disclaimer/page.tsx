// DRAFT TEMPLATE awaiting the owner's lawyer. Do not reword: the owner fills in the [BRACKETS] and the lawyer approves the text.
import type { Metadata } from "next";
import Link from "next/link";
import { LegalCallout, LegalPage, LegalSection } from "@/components/legal/LegalPage";
import { legalConfig } from "@/lib/legal-config";

export const metadata: Metadata = {
  title: "Disclaimer",
  description: "BigStocks.com publishes news, plain-English summaries, a health check and free stock picks. It is information, not advice.",
};

export default function DisclaimerPage() {
  return (
    <LegalPage
      title="Legal Disclaimer"
      updated={`Last updated ${legalConfig.dates.disclaimer.updated} · Effective ${legalConfig.dates.disclaimer.effective}`}
      intro="BigStocks.com publishes news, plain-English summaries, a health check and free stock picks. It is information, not advice. Please read this before you act on anything you see here."
      draft={false}
    >
      <LegalSection title="Not investment advice">
        <p>
          BigStocks.com, operated by {legalConfig.companyName}, is not a registered investment adviser, broker-dealer, or financial analyst. We do not know your financial situation, investment objectives, or risk tolerance. All news, research, analyses, prices, emails, SMS messages, and other content on this Website are provided solely as general market information for educational and informational purposes and do not constitute investment, financial, legal, or tax advice.
        </p>
        <p>
          Content published by BigStocks.com operated by {legalConfig.companyName} should not be relied upon as a substitute for independent research or consultation with a licensed financial professional before making investment decisions. Market data, commentary, and other content are subject to change at any time without notice. Do not rely on news or alerts as the sole basis for trading decisions. Past performance, news events, and historical financial data are not indicative of future results.
        </p>
      </LegalSection>
      <LegalSection title="Free picks">
        <p>
          Our "Free picks" are ideas for further research, curated by our team using public information and specialized tools. They are not personalized recommendations or solicitations to buy, sell, or hold any security or investment product. {legalConfig.companyName} and its affiliates may or may not hold positions in the securities mentioned.
        </p>
      </LegalSection>
      <LegalSection title="Sponsored content and compensation">
        <p>
          Some news, alerts and picks are paid for by the company featured or a third party. Every paid item is labeled &quot;Sponsored&quot; and
          says who paid, how much and in what form, as Section 17(b) of the Securities Act requires.
        </p>
        <ul>
          <li>Sponsored items are never mixed with or counted as our free picks.</li>
        </ul>
      </LegalSection>
      <LegalSection title="News, filings and AI summaries">
        <p>
          We collect press releases and SEC filings from <a href="https://www.sec.gov/edgar/search/">SEC EDGAR</a>, <a href="https://www.prnewswire.com/">PR Newswire</a>, <a href="https://www.globenewswire.com/">GlobeNewsWire</a>, <a href="https://www.accessnewswire.com/">AccessNewswire</a>, <a href="https://www.benzinga.com/">Benzinga</a> and other sources. We do not write them and are not responsible for what companies say in them.
        </p>
        <p>
          We use a combination of Artificial Intelligence, public internet data, human review and editorial oversight to create summaries of the collected information. These summaries can contain mistakes or leave out important details. Always read the original sources before acting.
        </p>
      </LegalSection>
      <LegalSection title="Health check">
        <p>
          The health check is a simple Strong, Mixed or Weak result calculated from a company&apos;s own SEC financial data. It describes past
          filings only. It is not a rating of the stock, does not predict its price and can be wrong if the filings are wrong or late.
        </p>
      </LegalSection>
      <LegalSection title="Prices and data">
        <p>
          Prices and charts provided by BigStocks.com may be delayed or unavailable. Data can be incomplete, late or inaccurate. We make no promise that anything on the site is complete, current or error-free.
        </p>
      </LegalSection>
      <LegalSection title="Forward-looking statements">
        <p>
          Press releases and filings often contain forward-looking statements about plans and expectations. These are the company&apos;s, not
          ours, and actual results can differ greatly.
        </p>
      </LegalSection>
      <LegalSection title="Your responsibility">
        <p>
          You are solely responsible for your investment decisions. To the fullest extent the law allows, {legalConfig.companyName} is not liable for any loss from using or relying on the information you see on BigStocks.com or emailed to you by bigstocks.com. See our <Link href="/terms">Terms of use</Link> for the full terms.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
