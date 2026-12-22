import { useTranslation } from "react-i18next";

type TransferProgressProps = {
  /** Where the texts are: exporting or importing. */
  texts: "dump" | "dumpImport";
  label: string;
  progress: number;
  processed: number;
  total: number;
  successRate: number;
  batchIndex: number;
  batchCount: number;
};

const TransferProgress = ({
  texts,
  label,
  progress,
  processed,
  total,
  successRate,
  batchIndex,
  batchCount
}: TransferProgressProps) => {
  const { t, i18n } = useTranslation();
  const count = new Intl.NumberFormat(i18n.language);

  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3">
      <div className="flex justify-between">
        <span role="status">{label || t(`${texts}.progress`)}</span>
        <span className="font-mono">{progress}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={t(`${texts}.progress`)}
        aria-valuenow={progress}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 overflow-hidden rounded-full bg-line"
      >
        <div
          className="h-full rounded-full bg-[#5b9dff] transition-[width]"
          style={{ width: `${progress}%` }}
        />
      </div>
      <div className="flex flex-wrap gap-5 text-muted">
        <span>
          {t(`${texts}.items`)} {count.format(processed)} /{" "}
          {count.format(total)}
        </span>
        <span>
          {t(`${texts}.successRate`)} {successRate}%
        </span>
        {batchCount > 0 ? (
          <span>
            {t(`${texts}.batch`)} {Math.min(batchIndex, batchCount)}/
            {batchCount}
          </span>
        ) : null}
      </div>
    </div>
  );
};

export default TransferProgress;
