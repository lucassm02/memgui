import {
  ChangeEvent,
  DragEvent,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { useTranslation } from "react-i18next";

import Modal from "./Modal";
import TransferProgress from "./TransferProgress";
import { KeyData } from "@/ui/contexts";
import { openTransferSocket } from "@/ui/services/transferSocket";

type ImportStatus =
  | "idle"
  | "ready"
  | "connecting"
  | "running"
  | "done"
  | "cancelled"
  | "error";

type DumpImportModalProps = {
  isOpen: boolean;
  connectionId: string;
  onClose: () => void;
  onImportComplete?: () => void;
};

type ImportMessage =
  | {
      type: "import-start";
      total: number;
      batchSize: number;
      batchCount: number;
    }
  | {
      type: "import-batch";
      batchIndex: number;
      batchCount: number;
      processed: number;
      total: number;
      successCount: number;
      failureCount: number;
      progress: number;
      successRate: number;
    }
  | {
      type: "import-complete";
      total: number;
      processed: number;
      successCount: number;
      failureCount: number;
      durationMs: number;
    }
  | {
      type: "import-cancelled";
      total: number;
      processed: number;
      successCount: number;
      failureCount: number;
      durationMs: number;
    }
  | {
      type: "import-error";
      message: string;
    };

const DEFAULT_BATCH_SIZE = 50;

const resolveDumpItems = (payload: unknown): KeyData[] | null => {
  const items = Array.isArray(payload)
    ? payload
    : (payload as { items?: unknown })?.items;

  if (!Array.isArray(items)) {
    return null;
  }

  const results: KeyData[] = [];

  for (const entry of items) {
    if (!entry || typeof entry !== "object") {
      continue;
    }

    const record = entry as {
      key?: unknown;
      value?: unknown;
      size?: unknown;
      timeUntilExpiration?: unknown;
    };

    const key = typeof record.key === "string" ? record.key : "";
    if (!key) {
      continue;
    }

    if (record.value === undefined) {
      continue;
    }

    const value =
      typeof record.value === "string" ? record.value : String(record.value);
    const size = typeof record.size === "number" ? record.size : 0;
    const timeUntilExpiration =
      typeof record.timeUntilExpiration === "number"
        ? record.timeUntilExpiration
        : undefined;

    results.push({ key, value, size, timeUntilExpiration });
  }

  return results;
};

const DumpImportModal = ({
  isOpen,
  connectionId,
  onClose,
  onImportComplete
}: DumpImportModalProps) => {
  const { t } = useTranslation();

  const [status, setStatus] = useState<ImportStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [successRate, setSuccessRate] = useState(0);
  const [processed, setProcessed] = useState(0);
  const [total, setTotal] = useState(0);
  const [batchIndex, setBatchIndex] = useState(0);
  const [batchCount, setBatchCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileError, setFileError] = useState("");
  const [dragActive, setDragActive] = useState(false);

  const socketRef = useRef<WebSocket | null>(null);
  const itemsRef = useRef<KeyData[]>([]);
  const cursorRef = useRef(0);
  const batchSizeRef = useRef(DEFAULT_BATCH_SIZE);
  const cancelRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const statusRef = useRef<ImportStatus>(status);

  const statusLabel = useMemo(() => {
    switch (status) {
      case "ready":
        return t("dumpImport.ready");
      case "connecting":
        return t("dumpImport.preparing");
      case "running":
        return t("dumpImport.running");
      case "done":
        return t("dumpImport.done");
      case "cancelled":
        return t("dumpImport.cancelled");
      case "error":
        return t("dumpImport.error");
      default:
        return "";
    }
  }, [status, t]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const canPickFile = status !== "running" && status !== "connecting";
  const canStart = status === "ready" && !!connectionId;

  const cleanupSocket = () => {
    socketRef.current?.close();
    socketRef.current = null;
  };

  useEffect(() => {
    if (!isOpen) {
      cleanupSocket();
      return;
    }

    setStatus("idle");
    statusRef.current = "idle";
    setProgress(0);
    setSuccessRate(0);
    setProcessed(0);
    setTotal(0);
    setBatchIndex(0);
    setBatchCount(0);
    setErrorMessage("");
    setFileError("");
    setFileName("");
    itemsRef.current = [];
    cursorRef.current = 0;
    batchSizeRef.current = DEFAULT_BATCH_SIZE;
    cancelRef.current = false;

    return () => {
      cleanupSocket();
    };
  }, [isOpen]);

  const loadDumpFile = async (file: File) => {
    setFileError("");
    setErrorMessage("");
    setStatus("idle");
    statusRef.current = "idle";
    setFileName(file.name);
    setProgress(0);
    setSuccessRate(0);
    setProcessed(0);
    setBatchIndex(0);
    setBatchCount(0);
    setTotal(0);

    try {
      const text = await file.text();
      const sanitized = text.replace(/^\uFEFF/, "");
      const parsed = JSON.parse(sanitized) as unknown;
      const resolved = resolveDumpItems(parsed);
      if (!resolved) {
        setFileError(t("dumpImport.invalidFile"));
        itemsRef.current = [];
        setTotal(0);
        setStatus("error");
        statusRef.current = "error";
        return;
      }

      if (resolved.length === 0) {
        setFileError(t("dumpImport.empty"));
        itemsRef.current = [];
        setTotal(0);
        setStatus("error");
        statusRef.current = "error";
        return;
      }

      itemsRef.current = resolved;
      setTotal(resolved.length);
      setStatus("ready");
      statusRef.current = "ready";
    } catch (_error) {
      setFileError(t("dumpImport.invalidFile"));
      itemsRef.current = [];
      setTotal(0);
      setStatus("error");
      statusRef.current = "error";
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    await loadDumpFile(file);
  };

  const handlePickFile = () => {
    fileInputRef.current?.click();
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragActive(true);
  };

  const handleDragLeave = () => {
    setDragActive(false);
  };

  const handleDrop = async (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) {
      return;
    }
    await loadDumpFile(file);
  };

  const sendNextBatch = () => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return;
    }

    if (cancelRef.current) {
      return;
    }

    const items = itemsRef.current;
    if (cursorRef.current >= items.length) {
      return;
    }

    const batch = items
      .slice(cursorRef.current, cursorRef.current + batchSizeRef.current)
      .map(({ key, value, timeUntilExpiration }) => ({
        key,
        value,
        timeUntilExpiration
      }));

    cursorRef.current += batch.length;
    socket.send(JSON.stringify({ type: "batch", items: batch }));
  };

  const startImport = () => {
    if (!connectionId) {
      setStatus("error");
      statusRef.current = "error";
      setErrorMessage(t("dumpImport.error"));
      return;
    }

    if (itemsRef.current.length === 0) {
      setFileError(t("dumpImport.empty"));
      setStatus("error");
      statusRef.current = "error";
      return;
    }

    cancelRef.current = false;
    cursorRef.current = 0;
    setErrorMessage("");
    setFileError("");
    setStatus("connecting");
    statusRef.current = "connecting";
    setProgress(0);
    setSuccessRate(0);
    setProcessed(0);
    setBatchIndex(0);
    setBatchCount(0);

    const socket = openTransferSocket("import", connectionId);
    if (!socket) {
      setStatus("error");
      statusRef.current = "error";
      setErrorMessage(t("dumpImport.error"));
      return;
    }
    socketRef.current = socket;

    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: "start",
          total: itemsRef.current.length,
          batchSize: DEFAULT_BATCH_SIZE
        })
      );
    };

    socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as ImportMessage;
        if (!payload || typeof payload !== "object") {
          return;
        }

        switch (payload.type) {
          case "import-start": {
            setStatus("running");
            statusRef.current = "running";
            setTotal(payload.total);
            setBatchCount(payload.batchCount);
            batchSizeRef.current = payload.batchSize || DEFAULT_BATCH_SIZE;
            if (payload.total === 0) {
              setProgress(100);
            }
            sendNextBatch();
            break;
          }
          case "import-batch": {
            setProcessed(payload.processed);
            setTotal(payload.total);
            setBatchIndex(payload.batchIndex);
            setBatchCount(payload.batchCount);
            setProgress(payload.progress);
            setSuccessRate(payload.successRate);
            sendNextBatch();
            break;
          }
          case "import-complete": {
            setStatus("done");
            statusRef.current = "done";
            setProcessed(payload.processed);
            setTotal(payload.total);
            setProgress(100);
            const rate =
              payload.total > 0
                ? Math.round((payload.successCount / payload.total) * 100)
                : 100;
            setSuccessRate(rate);
            cleanupSocket();
            if (onImportComplete) {
              onImportComplete();
            }
            break;
          }
          case "import-cancelled": {
            setStatus("cancelled");
            statusRef.current = "cancelled";
            setProcessed(payload.processed);
            setTotal(payload.total);
            const rate =
              payload.total > 0
                ? Math.round((payload.successCount / payload.total) * 100)
                : 0;
            setSuccessRate(rate);
            setProgress(
              payload.total > 0
                ? Math.round((payload.processed / payload.total) * 100)
                : 0
            );
            cleanupSocket();
            break;
          }
          case "import-error": {
            setStatus("error");
            statusRef.current = "error";
            setErrorMessage(payload.message || t("dumpImport.error"));
            cleanupSocket();
            break;
          }
          default:
            break;
        }
      } catch (_error) {
        setStatus("error");
        statusRef.current = "error";
        setErrorMessage(t("dumpImport.error"));
        cleanupSocket();
      }
    };

    socket.onerror = () => {
      setStatus("error");
      statusRef.current = "error";
      setErrorMessage(t("dumpImport.error"));
    };

    socket.onclose = (event) => {
      socketRef.current = null;
      if (
        statusRef.current === "connecting" ||
        statusRef.current === "running"
      ) {
        setStatus("error");
        setErrorMessage(`${t("dumpImport.error")} (${event.code})`);
      }
    };
  };

  const handleCancel = () => {
    cancelRef.current = true;
    statusRef.current = "cancelled";
    if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: "cancel" }));
      socketRef.current.close();
    }
    setStatus("cancelled");
  };

  const handleClose = () => {
    if (status === "running" || status === "connecting") {
      handleCancel();
    }
    onClose();
  };

  if (!isOpen) {
    return null;
  }

  const isRunning = status === "running" || status === "connecting";

  return (
    <Modal
      title={t("keyList.import")}
      onClose={isRunning ? undefined : handleClose}
      footer={
        isRunning ? (
          <button
            type="button"
            onClick={handleCancel}
            className="btn btn-danger"
          >
            {t("dumpImport.cancel")}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={handleClose}
              className="btn btn-ghost"
            >
              {t("dumpImport.close")}
            </button>
            <button
              type="button"
              onClick={startImport}
              disabled={!canStart}
              className="btn btn-primary"
            >
              {t("dumpImport.start")}
            </button>
          </>
        )
      }
    >
      <p className="text-muted">
        {t("dumpImport.description")} {t("dumpImport.fileHint")}
      </p>
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json"
        onChange={handleFileChange}
        disabled={!canPickFile}
        className="hidden"
      />
      <button
        type="button"
        data-autofocus
        disabled={!canPickFile}
        onClick={handlePickFile}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-lg border border-dashed p-6 disabled:cursor-not-allowed disabled:opacity-50 ${dragActive ? "border-link bg-selected" : "border-muted bg-canvas"}`}
      >
        {t("dumpImport.dropFile")}
      </button>
      {fileName ? (
        <div className="flex justify-between gap-4 rounded-md border border-line px-3 py-2.5">
          <span className="truncate font-mono">{fileName}</span>
          {status === "ready" ? (
            <span className="shrink-0 text-ok">
              ✓ {t("dumpImport.items")}: {total} · {t("dumpImport.ready")}
            </span>
          ) : null}
        </div>
      ) : null}
      {[fileError, errorMessage].filter(Boolean).map((message) => (
        <p key={message} role="alert" className="text-danger">
          {message}
        </p>
      ))}
      {total > 0 && status !== "ready" ? (
        <TransferProgress
          texts="dumpImport"
          label={statusLabel}
          progress={progress}
          processed={processed}
          total={total}
          successRate={successRate}
          batchIndex={batchIndex}
          batchCount={batchCount}
        />
      ) : null}
    </Modal>
  );
};

export default DumpImportModal;
