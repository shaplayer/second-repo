import { postalAddress, legalCompanyName } from "./config";

type LegalDates = { updated: string; effective: string };

type LegalConfig = {
  companyName: string;
  legalEmail: string;
  supportEmail: string;
  privacyEmail: string;
  securityEmail: string;
  readonly postalAddress: string;
  dates: {
    disclaimer: LegalDates;
    privacy: LegalDates;
    terms: LegalDates;
  };
  privacy: {
    emailProvider: string;
    emailProviderPolicyURL: string;
    hostingProvider: string;
    hostingProviderPolicyURL: string;
    databaseProvider: string;
    databaseProviderPolicyURL: string;
    analyticsCookies: string;
    deletionPeriod: string;
    consentRetentionPeriod: string;
  };
  terms: {
    liabilityLimit: string;
    state: string;
    courtLocation: string;
    arbitration: string;
  };
  disclaimer: {
    tradingWindow: string;
    tradingPolicy: string;
    holdingsPolicy: string;
  };
  smsTerms: { messagesPerDay: string };
};

/** Draft values for the owner to complete and have a lawyer review before launch. */
export const legalConfig: LegalConfig = {
  get companyName() {
    return legalCompanyName() ?? "[LEGAL COMPANY NAME]";
  },
  legalEmail: "support@bigstocks.com",
  supportEmail: "support@bigstocks.com",
  privacyEmail: "support@bigstocks.com",
  securityEmail: "support@bigstocks.com",
  get postalAddress() {
    return postalAddress() ?? "[POSTAL ADDRESS]";
  },
  dates: {
    disclaimer: { updated: "December 14, 2026", effective: "January 1, 2027" },
    privacy: { updated: "December 14, 2026", effective: "January 1, 2027" },
    terms: { updated: "December 14, 2026", effective: "January 1, 2027" },
  },
  privacy: {
    emailProvider: "resend",
    emailProviderPolicyURL: "https://resend.com/legal/privacy-policy",
    hostingProvider: "DigitalOcean",
    hostingProviderPolicyURL: "https://www.digitalocean.com/legal/privacy-policy",
    databaseProvider: "Supabase",
    databaseProviderPolicyURL: "https://supabase.com/privacy",
    analyticsCookies: "[analytics cookies]",
    deletionPeriod: "365 days",
    consentRetentionPeriod: "500 days",
  },
  terms: {
    liabilityLimit: "[$100]",
    state: "[STATE]",
    courtLocation: "[COUNTY, STATE]",
    arbitration: "[or by arbitration; describe if used]",
  },
  disclaimer: {
    tradingWindow: "[for X days before and after]",
    tradingPolicy: "[Describe your policy.]",
    holdingsPolicy: "[Describe your holdings policy.]",
  },
  smsTerms: { messagesPerDay: "[3]" },
};
