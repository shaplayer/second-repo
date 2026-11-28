"use client";

import type { AnalyticsConfig } from "./config";
import { publicPage, sanitizePayload, type AnalyticsEvent } from "./privacy";

export const preferenceKey = "bigstocks.analytics";
export const preferenceChanged = "bigstocks-analytics-preference";
let blocked = false;

type Tracker = { track: (payload: Record<string, unknown>) => Promise<void> };
declare global {
  interface Window {
    umami?: Tracker;
    umamiConfig?: { beforeSend: (type: string, payload: Record<string, unknown>) => Record<string, unknown> | null };
  }
}

export function preference(): "allowed" | "denied" | "unavailable" | "unset" {
  try {
    const value = window.localStorage.getItem(preferenceKey);
    return value === "allowed" || value === "denied" ? value : "allowed";
  } catch {
    return "unavailable";
  }
}

export function setPreference(value: "allowed" | "denied"): boolean {
  if (value === "denied") blocked = true;
  try {
    window.localStorage.setItem(preferenceKey, value);
    blocked = false;
    window.dispatchEvent(new Event(preferenceChanged));
    return true;
  } catch {
    blocked = true;
    window.dispatchEvent(new Event(preferenceChanged));
    return false;
  }
}

function permitted(config: AnalyticsConfig): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const browserDnt = (window as Window & { doNotTrack?: string }).doNotTrack;
  return !blocked && config.hostnames.includes(window.location.hostname)
    && nav.globalPrivacyControl !== true && nav.doNotTrack !== "1" && nav.doNotTrack !== "yes"
    && nav.msDoNotTrack !== "1" && browserDnt !== "1" && browserDnt !== "yes" && preference() === "allowed";
}

let config: AnalyticsConfig | null = null;
let loading: Promise<void> | null = null;

export function loadTracker(nextConfig: AnalyticsConfig): Promise<void> | null {
  config = nextConfig;
  if (!permitted(nextConfig) || !publicPage(window.location.pathname)) return null;
  if (window.umami) return Promise.resolve();
  if (loading) return loading;

  window.umamiConfig = {
    beforeSend: (type, payload) => permitted(nextConfig)
      ? sanitizePayload(type, payload, window.location.pathname, nextConfig.website, window.location.origin)
      : null,
  };
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${nextConfig.origin}/script.js`;
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.dataset.websiteId = nextConfig.website;
    script.dataset.autoTrack = "false";
    script.dataset.doNotTrack = "true";
    script.dataset.fetchCredentials = "omit";
    script.onload = () => {
      console.log("Analytics script loaded.");
      if (window.umami) resolve();
      else reject(new Error("Analytics tracker did not initialize."));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("Analytics tracker could not load."));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function trackPage(): void {
  send();
}

export function trackEvent(event: AnalyticsEvent): void {
  send(event);
}

function send(event?: AnalyticsEvent): void {
  if (!config || !permitted(config) || !publicPage(window.location.pathname) || !window.umami) return;
  const payload = { website: config.website, url: window.location.pathname, ...event };
  try {
    void window.umami.track(payload).catch(() => console.warn("Analytics event could not be sent."));
  } catch {
    console.warn("Analytics event could not be sent.");
  }
}
