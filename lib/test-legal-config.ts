import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import DisclaimerPage from "../app/disclaimer/page";
import PrivacyPage from "../app/privacy/page";
import SmsTermsPage from "../app/sms-terms/page";
import TermsPage from "../app/terms/page";
import { LegalPage } from "../components/legal/LegalPage";
import { finish, test } from "../scripts/testing";
import { legalConfig } from "./legal-config";

function renderPage(page: ReturnType<typeof TermsPage>): string {
  return renderToStaticMarkup(LegalPage(page.props).props.children);
}

async function main() {
  console.log("legal configuration tests");

  await test("shared values appear in page content and the shared questions section", () => {
    const saved = { companyName: legalConfig.companyName, supportEmail: legalConfig.supportEmail, legalEmail: legalConfig.legalEmail };
    try {
      legalConfig.companyName = "Example Legal Company";
      legalConfig.supportEmail = "support@example.test";
      legalConfig.legalEmail = "legal@example.test";
      for (const page of [TermsPage(), DisclaimerPage(), PrivacyPage(), SmsTermsPage()]) {
        const html = renderPage(page);
        assert.ok(html.includes("Example Legal Company"));
        assert.ok(html.includes("legal@example.test"));
        assert.ok(html.includes("Draft template."));
      }
      assert.equal(renderPage(TermsPage()).split("Example Legal Company").length - 1, 3);
      assert.equal(renderPage(DisclaimerPage()).split("Example Legal Company").length - 1, 4);
      assert.ok(renderPage(TermsPage()).includes("support@example.test"));
      assert.ok(renderPage(SmsTermsPage()).includes("support@example.test"));
    } finally {
      Object.assign(legalConfig, saved);
    }
  });

  await test("page dates and policy fields are independent", () => {
    const savedDate = legalConfig.dates.privacy.updated;
    const savedProvider = legalConfig.privacy.emailProvider;
    const savedLimit = legalConfig.terms.liabilityLimit;
    try {
      legalConfig.dates.privacy.updated = "January 1, 2027";
      legalConfig.privacy.emailProvider = "Example Provider";
      legalConfig.terms.liabilityLimit = "$200";
      assert.ok(renderPage(PrivacyPage()).includes("Last updated January 1, 2027"));
      assert.ok(renderPage(PrivacyPage()).includes("Email delivery: Example Provider"));
      assert.ok(!renderPage(TermsPage()).includes("January 1, 2027"));
      assert.ok(renderPage(TermsPage()).includes("liability is limited to $200"));
    } finally {
      legalConfig.dates.privacy.updated = savedDate;
      legalConfig.privacy.emailProvider = savedProvider;
      legalConfig.terms.liabilityLimit = savedLimit;
    }
  });

  await test("postal address uses configured address and preserves the placeholder when missing", () => {
    const saved = process.env.COMPANY_POSTAL_ADDRESS;
    try {
      delete process.env.COMPANY_POSTAL_ADDRESS;
      assert.ok(renderPage(TermsPage()).includes("[POSTAL ADDRESS]"));
      process.env.COMPANY_POSTAL_ADDRESS = "42 Sample Road";
      assert.ok(renderPage(TermsPage()).includes("42 Sample Road"));
    } finally {
      if (saved === undefined) delete process.env.COMPANY_POSTAL_ADDRESS;
      else process.env.COMPANY_POSTAL_ADDRESS = saved;
    }
  });

  if (!finish("legal configuration tests")) process.exit(1);
}

main();
