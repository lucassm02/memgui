const UNITS = [
  ["day", 86400],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1]
] as const;

/** Rounds down to the largest unit that fits: 850 becomes "14 min". */
export const formatDuration = (seconds: number, language: string) => {
  const [unit, size] =
    UNITS.find(([, length]) => seconds >= length) ?? UNITS[3];
  return new Intl.NumberFormat(language, {
    style: "unit",
    unit,
    unitDisplay: "short"
  }).format(Math.floor(seconds / size));
};
