// DRAFT TEMPLATE awaiting the owner's lawyer. Do not reword: the owner fills in the [BRACKETS] and the lawyer approves the text.
import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";
import { legalConfig } from "@/lib/legal-config";

export const metadata: Metadata = {
  title: "Terms of use",
  description: "The agreement between you and BigStocks.com for using the website and alerts.",
};

export default function TermsPage() {
  const intro = `Your affirmative act of using our website located at www.bigstocks.com (and all associated sites linked to it) or services ("BigStocks.com") signifies that you agree to the following terms and conditions of use ("Terms of Use"). BigStocks.com is the property of ${legalConfig.companyName} ("us," "we," or "our").`
  return (
    <LegalPage
      title="Terms of use"
      updated={`Last updated ${legalConfig.dates.terms.updated} · Effective ${legalConfig.dates.terms.effective}`}
      intro={intro}
      draft={false}
    >
      <LegalSection title="Registered users">
        <p>
          If you register as a user (a "Subscriber") of any of the features of BigStocks.com, during the registration process you may be prompted to click "Register Now", "Submit" or a similar button; your clicking on such button will further confirm your agreement to be legally bound by these Terms of Use.
        </p>
        <p>
          In consideration of your use of the <a href="https://www.bigstocks.com">BigStocks.com</a> website, you represent that you are of legal age to form a binding contract and are not a person barred from receiving BigStocks services under the laws of the respective applicable jurisdiction. You also agree to: (a) provide true, accurate, current and complete information about yourself as prompted by the BigStocks.com's registration form (the "Registration Data") and (b) maintain and promptly update the Registration Data to keep it true, accurate, current and complete. If you provide any information that is untrue, inaccurate, not current or incomplete, or BigStocks has reasonable grounds to suspect that such information is untrue, inaccurate, not current or incomplete, BigStocks has the right to suspend or terminate your account and refuse any and all current or future use of the BigStocks services (or any portion thereof).
        </p>
        <p>
          You represent and warrant that you have all intellectual property rights, including all necessary patent, trademark, trade secret, copyright or other proprietary rights, in and to your content. If you use third-party materials, you represent and warrant that you have the right to distribute third-party material in the content. You agree that you will not submit material that is copyrighted, protected by trade secret or otherwise subject to third-party proprietary rights, including patent, privacy and publicity rights, unless you are the owner of such rights or have permission from their rightful owner to submit the material.
        </p>
        <p>
          We may remove your content without notice if we reasonably believe that you're in violation of our Terms of Use.
        </p>
      </LegalSection>
      <LegalSection title="Data & information">
        <p>
          Our proprietary derivation consumes raw market news, events, filings and price information from various sources and curates them with multiple derivation process to produce the news we circulate, later consumed by the website and notification engine. Derived data is sourced and supplied from various sources and can therefore be blended.
        </p>
        <p>
          The derivation process might involve changing any price information, news events or filing data. The derived data is only ever displayed to our non-professional clients, the derived data price then being the proprietary value of an organization.
        </p>
        <p>
          At no point is raw data accessible by any client, nor can said data be reverse-engineered in any manner. All markets are passed through the same derivation engine.
        </p>
      </LegalSection>
      <LegalSection title="Access, security and prohibited uses">
        <p>
          You accept responsibility for the confidentiality and use of any username and email address that use to register for your access to and use of our services. You are responsible for maintaining the confidentiality of email account and are fully responsible for all activities that occur under your account. BigStocks cannot and will not be liable for any loss or damage from your failure to comply with this security obligation. You agree to (a) immediately notify BigStocks of any unauthorized use of your account or any other breach of security, and (b) ensure that you exit from your account at the end of each session. BigStocks cannot and will not be liable for any loss or damage arising from your failure to comply.
        </p>
        <p>
          In addition to the restrictions set out in section 2 (data and information usage), your license to access and use BigStocks and our services does not include, and you must not, directly or indirectly, without our prior express written consent: (a) use any robot, spider, scraper, crawler, data mining tool, or other automated means or similar data gathering and extraction tool to access, monitor, copy, collect, or extract any content, data, or market data from BigStocks or our services, including by accessing or querying internal or undocumented endpoints or real-time data feeds, or by circumventing, disabling, or otherwise interfering with any rate limits, usage limits, or other access controls, provided that this restriction does not apply to (i) operators of public search engines indexing publicly available pages of BigStocks, in accordance with our robots.txt file, solely to create publicly available search indices, or (ii) access through official BigStocks APIs or other interfaces that we expressly make available for that purpose, in accordance with their applicable terms; (b) reverse engineer, decompile, disassemble, decrypt, or otherwise attempt to derive the source code, underlying algorithms, data structures, models, or non-public interfaces of BigStocks, our services, or any software made available through them, except to the extent applicable law expressly permits this notwithstanding this restriction; (c) use any content, data, or market data obtained from BigStocks or our services, including charts, indicators, scripts, publications, and output from AI Features, to train, fine-tune, test, or improve any artificial intelligence or machine-learning model, or to create, compile, or supplement any database, dataset, or other collection of information that is shared with others or used for commercial purposes; (d) access or use BigStocks or our services to build, develop, or improve a product or service that competes with BigStocks, including by replicating its features, functions, or user interface; or (e) develop, offer, distribute, or make available any software, browser extension, script, tool, or service, or otherwise assist or enable any other person, to do any of the things described in (a) to (d) above.
        </p>
        <p>
          Any access to or use of BigStocks or our services in breach of this section 3 is unauthorized and automatically terminates the license granted to you under these Terms of Use, without prejudice to any of our other rights and remedies, including those described in section 2 and section 5 (termination). All rights not expressly granted to you in these Terms of Use are reserved and retained by BigStocks, our affiliates, and our Data Providers.
        </p>
      </LegalSection>
      <LegalSection title="Third-party sites and advertisers">
        <p>
          Our software, website and/or services may include software components supplied by third parties which are utilized by permission of the respective licensors and/or copyright holders on the terms provided by such parties ("Third-party software"). BigStocks.com expressly disclaims any warranty or other assurance to you regarding third-party software. Please note that your use of the third-party software will be governed by the terms and conditions of use and privacy policies of the third-party software providers, and not by these Terms of Use or our Privacy Policy.
        </p>
      </LegalSection>
      <LegalSection title="Termination">
        <p>
          Upon your request, your account can be deleted from BigStocks.com. You may delete your account at any time by visiting your Settings page. If you requested that your account be deleted, we will delete the personal data associated with your account. However, certain personal data will be retained if it has been integrated into data that is integral to our systems and site, including data in communications you have sent via our site. This data is necessarily retained for the integrity of the data on the site and our legitimate business purposes, including auditing, security, and other legitimate interests (please refer to our Privacy Policy for more information).
        </p>
        <p>
          You agree that BigStocks may, without prior notice, immediately terminate, limit your access to or suspend your BigStocks account and access to the BigStocks services. Cause for such termination, limitation of access or suspension shall include, but not be limited to, (a) breaches or violations of the Terms of Use or other incorporated agreements or guidelines, (b)requests by law enforcement or other government agencies, (c) discontinuance or material modification to the BigStocks services (or any part thereof), (d) unexpected technical or security issues or problems, (e) extended periods of inactivity, (f) and/or engagement by you in fraudulent or illegal activities. Further, you agree that all terminations, limitations of access and suspensions for cause shall be made in BigStocks's sole discretion and that BigStocks shall not be liable to you or any third party for any termination of your account, any associated email address, or access to the BigStocks services.
        </p>
      </LegalSection>
      <LegalSection title="Emails">
        <p>
          By creating an account with BigStocks, you agree that BigStocks can use your email address to send you marketing materials, service-related notices, important information messages, special offers, etc. You can unsubscribe from this by clicking on the link provided in the emails.
        </p>
      </LegalSection>
      <LegalSection title="Publications — no recommendation or advice status">
        <p>
          The information and publications are not meant to be, and do not constitute, financial, investment, trading, or other types of advice or recommendations supplied or endorsed by BigStocks.com. The same applies to content generated by AI Features and to output generated by AI agents.
        </p>
        <p>
          Any statement of view (which may be subject to change without notice) is the author's personal opinion, and the author makes no representations or warranties as to the accuracy or completeness of any information or analysis provided.
        </p>
        <p>
          The authors and BigStocks.com are not liable for any losses incurred as a result of any investment made on the basis of any perceived recommendation, forecast, or other information presented here.
        </p>
        <p>
          The contents of these publications should not be interpreted as an express or implicit promise, guarantee, or indication by BigStocks.com that customers will profit or that losses in connection with them can or will be limited if they rely on the information provided.
        </p>
      </LegalSection>
      <LegalSection title="Limitation of liability">
        <p>
          YOU EXPRESSLY UNDERSTAND AND AGREE THAT {legalConfig.companyName} AND ITS AFFILIATES, SUBSIDIARIES, OFFICERS, DIRECTORS, EMPLOYEES, AGENTS, PARTNERS AND LICENSORS SHALL NOT BE LIABLE TO YOU FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL OR EXEMPLARY DAMAGES, INCLUDING, BUT NOT LIMITED TO, DAMAGES FOR LOSS OF PROFITS, GOODWILL, USE, DATA, COST OF PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES, OR OTHER INTANGIBLE LOSSES (EVEN IF {legalConfig.companyName} HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGES), RESULTING FROM:
          <ul>
            <li>THE USE OR INABILITY TO USE THE SERVICE OR THE SOFTWARE OR SYSTEMS THAT MAKE THE SERVICES AVAILABLE;</li>
            <li>ANY CHANGES MADE TO THE SERVICE, PRICE OR ANY TEMPORARY OR PERMANENT CESSATION OF THE SERVICE OR ANY PART THEREOF;</li>
            <li>THE USE, DISCLOSURE, OR DISPLAY OF YOUR USER-GENERATED CONTENT;</li>
            <li>THE UNAUTHORIZED ACCESS TO OR ALTERATION OF YOUR TRANSMISSIONS OR DATA;</li>
            <li>THE DELETION OF, CORRUPTION OF, OR FAILURE TO STORE AND/OR SEND OR RECEIVE YOUR TRANSMISSIONS OR DATA ON OR THROUGH THE SERVICE;</li>
            <li>STATEMENTS OR CONDUCT OF ANY THIRD PARTY ON THE SERVICE;</li>
            <li>AND ANY OTHER MATTER RELATING TO THE SERVICE.</li>
          </ul>
        </p>
        <p>
          {legalConfig.companyName} may update these Rules at any time.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
