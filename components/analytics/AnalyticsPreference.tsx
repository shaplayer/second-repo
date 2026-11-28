"use client";

import { useEffect, useState } from "react";
import { preference, preferenceChanged, setPreference } from "@/lib/analytics/client";

export function AnalyticsPreference() {
  const [value, setValue] = useState<ReturnType<typeof preference>>("unset");
  const [error, setError] = useState(false);
  useEffect(() => {
    const update = () => setValue(preference());
    update();
    window.addEventListener(preferenceChanged, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(preferenceChanged, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return (
    <div className="fine">
      <span>Help us understand how the site is used. </span>
      <button type="button" className="min-h-11 border-0 bg-transparent p-0 text-left font-semibold underline"
        onClick={() => setError(!setPreference(value === "allowed" ? "denied" : "allowed"))}>
        {value === "allowed" ? "Turn off analytics" : "Allow analytics"}
      </button>
      {error && <span role="alert"> Your browser could not save this choice. Analytics is off in this tab.</span>}
    </div>
  );
}
