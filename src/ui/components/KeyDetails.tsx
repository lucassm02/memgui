import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { KeyData } from "@/ui/contexts";
import { useConnections, useModal } from "@/ui/hooks";
import { editorTheme } from "@/ui/utils/editor";
import { formatBytes } from "@/ui/utils/formatBytes";
import {
  detectFormat,
  formatExtensions,
  isBinary,
  prettyJson
} from "@/ui/utils/valueFormat";

type KeyDetailsProps = {
  item: KeyData;
  ttl: string;
  onClose: () => void;
};

const KeyDetails = ({ item, ttl, onClose }: KeyDetailsProps) => {
  const { handleDeleteKey } = useConnections();
  const { openEditModal, showConfirm } = useModal();
  const { t } = useTranslation();
  const [copiedValue, setCopiedValue] = useState<string | null>(null);

  const binary = isBinary(item.value);
  const format = useMemo(() => detectFormat(item.value), [item.value]);
  const text = useMemo(
    () => (format === "JSON" ? prettyJson(item.value) : item.value),
    [format, item.value]
  );
  const extensions = useMemo(
    () => [
      ...editorTheme,
      EditorView.lineWrapping,
      ...formatExtensions(format)
    ],
    [format]
  );

  const copy = async () => {
    await navigator.clipboard.writeText(item.value);
    setCopiedValue(item.value);
    setTimeout(() => setCopiedValue(null), 2000);
  };

  const confirmDelete = () =>
    showConfirm({
      title: t("keyList.deleteTitle"),
      message: t("keyList.deleteMessage", { key: item.key }),
      confirmLabel: t("common.delete"),
      type: "error",
      onConfirm: async () => {
        await handleDeleteKey(item.key);
      }
    });

  return (
    <aside
      aria-label={item.key}
      className="flex w-[clamp(280px,30%,460px)] shrink-0 flex-col gap-3 border-l border-line bg-panel p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="max-h-24 overflow-y-auto font-mono text-sm font-medium [overflow-wrap:anywhere]">
          {item.key}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          className="shrink-0 text-muted hover:text-fg"
        >
          ✕
        </button>
      </div>
      <div className="flex flex-wrap gap-x-4 text-xs text-muted">
        <span>{binary ? "BIN" : format}</span>
        <span title={`${item.size} B`}>{formatBytes(item.size)}</span>
        <span>TTL {ttl}</span>
      </div>
      <CodeMirror
        value={text}
        readOnly
        extensions={extensions}
        theme="none"
        height="100%"
        aria-label={t("keyList.columns.value")}
        basicSetup={{
          lineNumbers: false,
          foldGutter: false,
          highlightActiveLine: false
        }}
        className="min-h-0 flex-1 overflow-hidden rounded-md border border-line bg-canvas"
      />
      {binary ? (
        <p className="text-xs text-warn">{t("keyList.binaryWarning")}</p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={binary}
          onClick={() => openEditModal(item)}
          className="btn btn-primary"
        >
          {t("keyList.edit")}
        </button>
        <button
          type="button"
          disabled={binary}
          onClick={() => void copy()}
          className="btn"
        >
          {copiedValue === item.value ? t("common.copied") : t("keyList.copy")}
        </button>
        <button
          type="button"
          onClick={confirmDelete}
          className="btn btn-danger ml-auto"
        >
          {t("common.delete")}
        </button>
      </div>
    </aside>
  );
};

export default KeyDetails;
