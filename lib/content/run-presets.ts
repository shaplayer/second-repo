export const runPresets = {
  quarter_hour: { label: "Last 15 minutes", minutes: 15 },
  hourly: { label: "Last 60 minutes", minutes: 60 },
  daily: { label: "Last 24 hours", minutes: 24 * 60 },
  weekly: { label: "Last week", minutes: 7 * 24 * 60 },
} as const;

export type RunPreset = keyof typeof runPresets;

export function presetRange(preset: RunPreset, end: Date) {
  const endDate = new Date(end);
  endDate.setMilliseconds(0);
  const startDate = new Date(endDate.getTime() - runPresets[preset].minutes * 60000);
  return { start: startDate, end: endDate };
}
