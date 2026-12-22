import i18n from "@/ui/i18n";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) {
    return "-";
  }

  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const decimals = value < 10 ? 2 : value < 100 ? 1 : 0;
  const number = value.toLocaleString(i18n.language, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
  return `${number} ${units[unitIndex]}`;
}
