import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import DumpExportModal from "@/ui/components/DumpExportModal";
import DumpImportModal from "@/ui/components/DumpImportModal";
import { useConnections, useModal } from "@/ui/hooks";
import { formatBytes } from "@/ui/utils/formatBytes";
import { formatDuration } from "@/ui/utils/formatDuration";

export function Statistics() {
  const { t, i18n } = useTranslation();
  const {
    serverData,
    handleLoadServerData,
    totalKeyCount,
    currentConnection,
    handleFlushAllKeys,
    refreshKeyCount
  } = useConnections();
  const { showConfirm } = useModal();
  const [dumpModalOpen, setDumpModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);

  useEffect(() => {
    const interval = setInterval(() => {
      handleLoadServerData(false);
    }, 5000);
    return () => clearInterval(interval);
  }, [handleLoadServerData]);

  if (!serverData) return null;

  const info = serverData.serverInfo;
  const number = (value: unknown, options?: Intl.NumberFormatOptions) =>
    Number.isFinite(Number(value))
      ? new Intl.NumberFormat(i18n.language, options).format(Number(value))
      : "—";
  const reads = Number(info.get_hits) + Number(info.get_misses);
  const requests = Number(info.cmd_get) + Number(info.cmd_set);

  const metrics = [
    [
      t("statistics.cacheEfficiency"),
      reads > 0
        ? number(Number(info.get_hits) / reads, {
            style: "percent",
            maximumFractionDigits: 2
          })
        : "—"
    ],
    [
      t("statistics.requestsPerSecond"),
      number(requests / Math.max(Number(info.uptime), 1), {
        maximumFractionDigits: 2
      })
    ],
    [t("statistics.memoryUsed"), formatBytes(Number(info.bytes))],
    [
      t("keyList.title"),
      totalKeyCount === undefined ? "—" : number(totalKeyCount)
    ],
    [
      t("statistics.connections"),
      `${number(info.curr_connections)} / ${number(info.max_connections)}`
    ],
    [
      t("statistics.getSet"),
      `${number(info.cmd_get)} / ${number(info.cmd_set)}`
    ],
    [
      `${t("statistics.bytesRead")} / ${t("statistics.bytesWritten")}`,
      `${formatBytes(Number(info.bytes_read))} / ${formatBytes(Number(info.bytes_written))}`
    ],
    [
      t("statistics.expirationsEvictions"),
      `${number(info.expired_unfetched)} / ${number(info.evictions)}`
    ]
  ];

  const confirmFlushAll = () =>
    showConfirm({
      title: t("keyList.flushConfirmation.title"),
      message: `${currentConnection.name} · ${currentConnection.ssh?.host ?? currentConnection.host}:${currentConnection.port}\n\n${t("keyList.flushConfirmation.message")}`,
      confirmLabel: t("keyList.flushConfirmation.confirm"),
      cancelLabel: t("keyList.flushConfirmation.cancel"),
      type: "error",
      onConfirm: async () => {
        await handleFlushAllKeys();
      }
    });

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-semibold">{t("statistics.title")}</h1>
        <span className="text-muted">
          memcached {info.version} · {t("statistics.uptimeLabel")}:{" "}
          {formatDuration(Number(info.uptime), i18n.language)}
        </span>
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            onClick={() => setDumpModalOpen(true)}
            className="btn"
          >
            {t("keyList.export")}
          </button>
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="btn"
          >
            {t("keyList.import")}
          </button>
          <button
            type="button"
            onClick={confirmFlushAll}
            className="btn btn-danger ml-4"
          >
            {t("keyList.clearAll")}…
          </button>
        </div>
      </div>

      <dl className="grid shrink-0 grid-cols-4 gap-px overflow-hidden rounded-md border border-line bg-line">
        {metrics.map(([label, value]) => (
          <div key={label} className="min-w-0 bg-panel p-3.5">
            <dt className="truncate text-muted" title={label}>
              {label}
            </dt>
            <dd className="text-[clamp(16px,1.7vw,24px)] font-semibold tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <h2 className="mt-2 text-sm font-semibold">{t("statistics.slabs")}</h2>
      <table className="table-dense text-right font-mono text-xs">
        <thead className="font-sans">
          <tr>
            <th scope="col" className="w-[10%] text-left">
              {t("statistics.table.id")}
            </th>
            {["size", "total", "used", "free", "hits"].map((column) => (
              <th scope="col" key={column} className="w-[18%]">
                {t(`statistics.table.${column}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {info.slabs.map((slab) => (
            <tr key={slab.id}>
              <th scope="row" className="text-left font-normal">
                {slab.id}
              </th>
              <td>{slab.chunk_size} B</td>
              <td>{slab.total_chunks}</td>
              <td>{slab.used_chunks}</td>
              <td>{slab.free_chunks}</td>
              <td>{slab.get_hits}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <DumpExportModal
        isOpen={dumpModalOpen}
        onClose={() => setDumpModalOpen(false)}
        connectionId={currentConnection.id}
        connectionName={currentConnection.name}
        connectionHost={currentConnection.host}
        connectionPort={currentConnection.port}
      />
      <DumpImportModal
        isOpen={importModalOpen}
        onClose={() => {
          setImportModalOpen(false);
          void refreshKeyCount();
        }}
        connectionId={currentConnection.id}
        onImportComplete={() => {
          void refreshKeyCount();
        }}
      />
    </div>
  );
}
