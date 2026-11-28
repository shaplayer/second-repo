"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { AnalyticsConfig } from "@/lib/analytics/config";
import { loadTracker, preferenceChanged, preferenceKey, trackPage } from "@/lib/analytics/client";

export function Analytics({ config }: { config: AnalyticsConfig }) {
  const path = usePathname();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const changed = () => setRevision((n) => n + 1);
    const storageChanged = (event: StorageEvent) => {
      if (event.key === preferenceKey || event.key === null) changed();
    };
    window.addEventListener(preferenceChanged, changed);
    window.addEventListener("storage", storageChanged);
    return () => {
      window.removeEventListener(preferenceChanged, changed);
      window.removeEventListener("storage", storageChanged);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const tracker = loadTracker(config);
    if (tracker) {
      void tracker.then(() => {
        if (active && window.location.pathname === path) trackPage();
      }).catch(() => console.warn("Analytics tracker could not load."));
    }
    return () => { active = false; };
  }, [config.website, config.origin, path, revision]);

  return null;
}
