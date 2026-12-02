import { postalAddress } from "./config";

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
    smsTerms: LegalDates;
  };
  privacy: {
    emailProvider: string;
    smsProvider: string;
    hostingProvider: string;
    databaseProvider: string;
    analyticsProvider: string;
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
  companyName: "BigStocks.com",
  legalEmail: "info@bigstocks.com",
  supportEmail: "info@bigstocks.com",
  privacyEmail: "info@bigstocks.com",
  securityEmail: "info@bigstocks.com",
  get postalAddress() {
    return postalAddress() ?? "[POSTAL ADDRESS]";
  },
  dates: {
    disclaimer: { updated: "December 2, 2026", effective: "January 1, 2027" },
    privacy: { updated: "December 2, 2026", effective: "January 1, 2027" },
    terms: { updated: "December 2, 2026", effective: "January 1, 2027" },
    smsTerms: { updated: "December 2, 2026", effective: "January 1, 2027" },
  },
  privacy: {
    emailProvider: "[EMAIL PROVIDER]",
    smsProvider: "[SMS PROVIDER]",
    hostingProvider: "[HOSTING PROVIDER]",
    databaseProvider: "[DATABASE PROVIDER]",
    analyticsProvider: "[ANALYTICS PROVIDER, if any]",
    analyticsCookies: "[analytics cookies]",
    deletionPeriod: "[X days]",
    consentRetentionPeriod: "[X years]",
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
