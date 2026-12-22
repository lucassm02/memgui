import { EditorView } from "@codemirror/view";
import { invoke, isTauri } from "@tauri-apps/api/core";
import CodeMirror from "@uiw/react-codemirror";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import Modal from "./Modal";
import TransferProgress from "./TransferProgress";
import { parseKeyQuery } from "@/api/utils/keyQuery";
import { KeyData } from "@/ui/contexts";
import { openTransferSocket } from "@/ui/services/transferSocket";
import { editorTheme } from "@/ui/utils/editor";
import { queryLanguage } from "@/ui/utils/queryLanguage";

type DumpStatus =
  | "idle"
  | "prefetching"
  | "connecting"
  | "running"
  | "done"
  | "cancelled"
  | "error";

type DumpExportModalProps = {
  isOpen: boolean;
  connectionId: string;
  connectionName?: string;
  connectionHost?: string;
  connectionPort?: number;
  onClose: () => void;
};

type DumpMessage =
  | {
      type: "dump-start";
      total: number;
      batchSize: number;
      batchCount: number;
    }
  | {
      type: "dump-prefetch";
      total: number;
      batchSize: number;
      batchCount: number;
      indexCount?: number;
      cachedumpCount?: number;
    }
  | {
      type: "dump-batch";
      items: KeyData[];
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
      type: "dump-complete";
      total: number;
      processed: number;
      successCount: number;
      failureCount: number;
      durationMs: number;
    }
  | {
      type: "dump-cancelled";
      total: number;
      processed: number;
      successCount: number;
      failureCount: number;
      durationMs: number;
    }
  | {
      type: "dump-error";
      message: string;
    };

type PrefetchOptions = {
  autoStart?: boolean;
  force?: boolean;
};

type DumpFilters = {
  query?: string;
};

const DEFAULT_BATCH_SIZE = 50;

const buildDumpFilename = (
  name?: string,
  host?: string,
  port?: number,
  timestamp?: string
) => {
  const base = name || (host ? `${host}-${port ?? ""}` : "memcached");
  const safeBase = base.replace(/[^a-zA-Z0-9-_]+/g, "_");
  const stamp = (timestamp || new Date().toISOString()).replace(/[:.]/g, "-");
  return `memgui-dump-${safeBase}-${stamp}.json`;
};

const getQueryErrorMessage = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  const parsed = parseKeyQuery(trimmed);
  return "error" in parsed ? parsed.error : "";
};

const DumpExportModal = ({
  isOpen,
  connectionId,
  connectionName,
  connectionHost,
  connectionPort,
  onClose
}: DumpExportModalProps) => {
  const { t } = useTranslation();

  const [status, setStatus] = useState<DumpStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [successRate, setSuccessRate] = useState(0);
  const [processed, setProcessed] = useState(0);
  const [total, setTotal] = useState(0);
  const [batchIndex, setBatchIndex] = useState(0);
  const [batchCount, setBatchCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [downloadName, setDownloadName] = useState<string>("");
  const [saveMessage, setSaveMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [saveHandleName, setSaveHandleName] = useState("");
  const [queryInput, setQueryInput] = useState("");
  const [queryValidationActive, setQueryValidationActive] = useState(false);

  const socketRef = useRef<WebSocket | null>(null);
  const dataRef = useRef<KeyData[]>([]);
  const startedAtRef = useRef<string>("");
  const payloadRef = useRef<string | null>(null);
  const statusRef = useRef<DumpStatus>(status);
  const saveHandleRef = useRef<FileSystemFileHandle | null>(null);
  const startAfterPrefetchRef = useRef(false);
  const startDumpInternalRef = useRef<() => void>(() => {});

  const supportsSavePicker =
    !isTauri() &&
    typeof (
      window as unknown as { showSaveFilePicker?: () => Promise<unknown> }
    ).showSaveFilePicker === "function";

  const statusLabel = useMemo(() => {
    switch (status) {
      case "connecting":
        return t("dump.preparing");
      case "prefetching":
        return t("dump.prefetching");
      case "running":
        return t("dump.running");
      case "done":
        return t("dump.done");
      case "cancelled":
        return t("dump.cancelled");
      case "error":
        return t("dump.error");
      default:
        return "";
    }
  }, [status, t]);

  const queryError = useMemo(
    () => getQueryErrorMessage(queryInput),
    [queryInput]
  );
  const queryExtensions = useMemo(
    () => [...editorTheme, queryLanguage, EditorView.lineWrapping],
    []
  );
  const hasQueryError = queryError.length > 0;
  const shouldShowQueryError = queryValidationActive && hasQueryError;
  const inputsDisabled =
    status === "running" || status === "connecting" || status === "prefetching";
  const actionDisabled = !connectionId;

  const buildDumpFilters = useCallback((): DumpFilters | undefined => {
    const filters: DumpFilters = {};
    const query = queryInput.trim();
    if (query) {
      filters.query = query;
    }
    return Object.keys(filters).length > 0 ? filters : undefined;
  }, [queryInput]);

  const filtersSignature = useMemo(() => {
    const filters = buildDumpFilters();
    return filters ? JSON.stringify(filters) : "";
  }, [buildDumpFilters]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    if (
      statusRef.current === "running" ||
      statusRef.current === "connecting" ||
      statusRef.current === "prefetching"
    ) {
      return;
    }

    statusRef.current = "idle";
    setStatus("idle");
    setProgress(0);
    setSuccessRate(0);
    setProcessed(0);
    setTotal(0);
    setBatchIndex(0);
    setBatchCount(0);
    setErrorMessage("");
    setSaveMessage("");
    setDownloadName("");
    dataRef.current = [];
    payloadRef.current = null;
    startedAtRef.current = "";
    setQueryValidationActive(false);
  }, [filtersSignature, isOpen]);

  const handlePrefetchDump = useCallback(
    (options: PrefetchOptions = {}) => {
      if (!connectionId) {
        setStatus("error");
        statusRef.current = "error";
        setErrorMessage(t("dump.error"));
        return;
      }

      const currentStatus = statusRef.current;
      const shouldAutoStart = options.autoStart === true;

      if (
        !options.force &&
        (currentStatus === "connecting" || currentStatus === "running")
      ) {
        return;
      }

      if (currentStatus === "prefetching") {
        if (shouldAutoStart) {
          startAfterPrefetchRef.current = true;
        }
        return;
      }

      if (hasQueryError) {
        setQueryValidationActive(true);
        return;
      }

      const filters = buildDumpFilters();
      startAfterPrefetchRef.current = shouldAutoStart;

      socketRef.current?.close();
      socketRef.current = null;
      payloadRef.current = null;

      setStatus("prefetching");
      statusRef.current = "prefetching";
      setProgress(0);
      setSuccessRate(0);
      setProcessed(0);
      setTotal(0);
      setBatchIndex(0);
      setBatchCount(0);
      setErrorMessage("");
      setSaveMessage("");
      setDownloadName("");
      startedAtRef.current = "";

      const socket = openTransferSocket("dump", connectionId);
      if (!socket) {
        startAfterPrefetchRef.current = false;
        setStatus("error");
        statusRef.current = "error";
        setErrorMessage(t("dump.error"));
        return;
      }

      socketRef.current = socket;

      socket.onopen = () => {
        socket.send(
          JSON.stringify({
            type: "prefetch",
            batchSize: DEFAULT_BATCH_SIZE,
            filters
          })
        );
      };

      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as DumpMessage;
          if (!payload || typeof payload !== "object") {
            return;
          }

          if (payload.type === "dump-prefetch") {
            setTotal(payload.total);
            setBatchCount(payload.batchCount);
            setProgress(0);
            setSuccessRate(0);
            setProcessed(0);
            setBatchIndex(0);
            const shouldStart = startAfterPrefetchRef.current;
            startAfterPrefetchRef.current = false;
            statusRef.current = "idle";
            setStatus("idle");
            socket.close();
            if (shouldStart) {
              setTimeout(() => {
                startDumpInternalRef.current();
              }, 0);
            }
            return;
          }

          if (payload.type === "dump-error") {
            startAfterPrefetchRef.current = false;
            setStatus("error");
            statusRef.current = "error";
            setErrorMessage(payload.message);
            socket.close();
          }
        } catch (_error) {
          startAfterPrefetchRef.current = false;
          setStatus("error");
          statusRef.current = "error";
          setErrorMessage(t("dump.error"));
        }
      };

      socket.onerror = () => {
        startAfterPrefetchRef.current = false;
        setStatus("error");
        statusRef.current = "error";
        setErrorMessage(t("dump.error"));
      };

      socket.onclose = (event) => {
        socketRef.current = null;
        if (statusRef.current === "prefetching") {
          startAfterPrefetchRef.current = false;
          setStatus("error");
          statusRef.current = "error";
          setErrorMessage(`${t("dump.error")} (${event.code})`);
        }
      };
    },
    [buildDumpFilters, connectionId, t]
  );

  const startDumpInternal = useCallback(() => {
    if (!connectionId) {
      setStatus("error");
      statusRef.current = "error";
      setErrorMessage(t("dump.error"));
      return;
    }

    if (hasQueryError) {
      setQueryValidationActive(true);
      return;
    }

    if (
      statusRef.current === "connecting" ||
      statusRef.current === "running" ||
      statusRef.current === "prefetching"
    ) {
      return;
    }

    socketRef.current?.close();
    socketRef.current = null;
    payloadRef.current = null;
    dataRef.current = [];

    setStatus("connecting");
    statusRef.current = "connecting";
    setProgress(0);
    setSuccessRate(0);
    setProcessed(0);
    setBatchIndex(0);
    if (total === 0) {
      setBatchCount(0);
    }
    setErrorMessage("");
    setSaveMessage("");
    setDownloadName("");
    startedAtRef.current = new Date().toISOString();

    const filters = buildDumpFilters();
    const socket = openTransferSocket("dump", connectionId);
    if (!socket) {
      setStatus("error");
      statusRef.current = "error";
      setErrorMessage(t("dump.error"));
      return;
    }

    socketRef.current = socket;

    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: "start",
          batchSize: DEFAULT_BATCH_SIZE,
          filters
        })
      );
    };

    socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as DumpMessage;
        if (!payload || typeof payload !== "object") {
          return;
        }

        switch (payload.type) {
          case "dump-start": {
            setStatus("running");
            statusRef.current = "running";
            setTotal(payload.total);
            setBatchCount(payload.batchCount);
            if (payload.total === 0) {
              setProgress(100);
            }
            break;
          }
          case "dump-batch": {
            dataRef.current.push(...payload.items);
            setProcessed(payload.processed);
            setTotal(payload.total);
            setBatchIndex(payload.batchIndex);
            setBatchCount(payload.batchCount);
            setProgress(payload.progress);
            setSuccessRate(payload.successRate);
            break;
          }
          case "dump-complete": {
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
            const fileName = buildDumpFilename(
              connectionName,
              connectionHost,
              connectionPort,
              startedAtRef.current
            );
            const payloadContent = JSON.stringify(
              {
                exportedAt: startedAtRef.current,
                connection: {
                  name: connectionName || null,
                  host: connectionHost || null,
                  port: connectionPort || null
                },
                total: payload.total,
                successCount: payload.successCount,
                failureCount: payload.failureCount,
                items: dataRef.current
              },
              null,
              2
            );
            payloadRef.current = payloadContent;
            setDownloadName(fileName);
            break;
          }
          case "dump-cancelled": {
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
            break;
          }
          case "dump-error": {
            setStatus("error");
            statusRef.current = "error";
            setErrorMessage(payload.message);
            break;
          }
          default:
            break;
        }
      } catch (_error) {
        setStatus("error");
        statusRef.current = "error";
        setErrorMessage(t("dump.error"));
      }
    };

    socket.onerror = () => {
      setStatus("error");
      statusRef.current = "error";
      setErrorMessage(t("dump.error"));
    };

    socket.onclose = (event) => {
      socketRef.current = null;
      if (
        statusRef.current === "connecting" ||
        statusRef.current === "prefetching" ||
        statusRef.current === "running"
      ) {
        setStatus("error");
        statusRef.current = "error";
        setErrorMessage(`${t("dump.error")} (${event.code})`);
      }
    };
  }, [
    buildDumpFilters,
    connectionHost,
    connectionId,
    connectionName,
    connectionPort,
    t,
    total
  ]);

  useEffect(() => {
    startDumpInternalRef.current = startDumpInternal;
  }, [startDumpInternal]);

  useEffect(() => {
    if (!isOpen) {
      socketRef.current?.close();
      socketRef.current = null;
      payloadRef.current = null;
      saveHandleRef.current = null;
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
    setSaveMessage("");
    setDownloadName("");
    setSaveHandleName("");
    dataRef.current = [];
    payloadRef.current = null;
    saveHandleRef.current = null;
    startedAtRef.current = "";
    startAfterPrefetchRef.current = false;

    return () => {
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [isOpen, connectionId]);

  const handleCancel = () => {
    startAfterPrefetchRef.current = false;
    statusRef.current = "cancelled";
    if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: "cancel" }));
      socketRef.current.close();
    }
    socketRef.current?.close();
    setStatus("cancelled");
  };

  const handleClose = () => {
    if (
      status === "running" ||
      status === "connecting" ||
      status === "prefetching"
    ) {
      handleCancel();
    }
    onClose();
  };

  const handleStartDump = () => {
    if (statusRef.current === "connecting" || statusRef.current === "running") {
      return;
    }
    handlePrefetchDump({ autoStart: true, force: true });
  };

  const handlePickSaveLocation = async () => {
    const picker = (
      window as unknown as {
        showSaveFilePicker?: (options: {
          suggestedName?: string;
          types?: { description: string; accept: Record<string, string[]> }[];
        }) => Promise<FileSystemFileHandle>;
      }
    ).showSaveFilePicker;

    if (!picker) {
      return;
    }

    try {
      const handle = await picker({
        suggestedName:
          downloadName ||
          buildDumpFilename(connectionName, connectionHost, connectionPort),
        types: [
          {
            description: "JSON",
            accept: { "application/json": [".json"] }
          }
        ]
      });
      saveHandleRef.current = handle;
      setSaveHandleName(handle.name);
    } catch (error) {
      if ((error as { name?: string }).name !== "AbortError") {
        setErrorMessage(t("dump.saveError"));
      }
    }
  };

  const handleSaveDump = async () => {
    const payload = payloadRef.current;
    if (!payload) {
      return;
    }

    setSaveMessage("");
    setErrorMessage("");

    if (isTauri()) {
      try {
        setIsSaving(true);
        const saved = await invoke<boolean>("dump_save", {
          name: downloadName,
          contents: payload
        });
        if (saved) {
          setSaveMessage(t("dump.saved"));
        }
      } catch (_error) {
        setErrorMessage(t("dump.saveError"));
      } finally {
        setIsSaving(false);
      }
      return;
    }

    if (saveHandleRef.current) {
      try {
        setIsSaving(true);
        const writable = await saveHandleRef.current.createWritable();
        await writable.write(payload);
        await writable.close();
        setSaveMessage(t("dump.saved"));
        return;
      } catch (error) {
        if ((error as { name?: string }).name !== "AbortError") {
          setErrorMessage(t("dump.saveError"));
        }
      } finally {
        setIsSaving(false);
      }
    }

    const savePicker = (
      window as unknown as {
        showSaveFilePicker?: (options: {
          suggestedName?: string;
          types?: { description: string; accept: Record<string, string[]> }[];
        }) => Promise<{
          createWritable: () => Promise<{
            write: (data: string | Blob) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      }
    ).showSaveFilePicker;

    if (savePicker) {
      try {
        setIsSaving(true);
        const handle = await savePicker({
          suggestedName:
            downloadName ||
            buildDumpFilename(connectionName, connectionHost, connectionPort),
          types: [
            {
              description: "JSON",
              accept: { "application/json": [".json"] }
            }
          ]
        });
        const writable = await handle.createWritable();
        await writable.write(payload);
        await writable.close();
        setSaveMessage(t("dump.saved"));
      } catch (error) {
        if ((error as { name?: string }).name !== "AbortError") {
          setErrorMessage(t("dump.saveError"));
        }
      } finally {
        setIsSaving(false);
      }
      return;
    }

    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download =
      downloadName ||
      buildDumpFilename(connectionName, connectionHost, connectionPort);
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  if (!isOpen) {
    return null;
  }

  return (
    <Modal
      title={t("keyList.export")}
      onClose={inputsDisabled ? undefined : handleClose}
      footer={
        inputsDisabled ? (
          <button
            type="button"
            onClick={handleCancel}
            className="btn btn-danger"
          >
            {t("dump.cancel")}
          </button>
        ) : status === "done" ? (
          <>
            <button
              type="button"
              onClick={handleClose}
              className="btn btn-ghost"
            >
              {t("dump.close")}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveDump()}
              disabled={isSaving}
              className="btn btn-primary"
            >
              {t("dump.save")}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => handlePrefetchDump()}
              disabled={actionDisabled}
              className="btn mr-auto"
            >
              {t("dump.prefetch")}
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="btn btn-ghost"
            >
              {t("dump.close")}
            </button>
            <button
              type="button"
              onClick={() => handleStartDump()}
              disabled={actionDisabled}
              className="btn btn-primary"
            >
              {t("dump.start")}
            </button>
          </>
        )
      }
    >
      <p className="text-muted">
        {t("dump.description")} {t("dump.filters.hint")}
      </p>
      <div className="field">
        {t("dump.filters.queryLabel")}
        <CodeMirror
          value={queryInput}
          onChange={setQueryInput}
          theme="none"
          extensions={queryExtensions}
          placeholder={t("dump.filters.queryPlaceholder")}
          aria-label={t("dump.filters.queryLabel")}
          maxHeight="120px"
          editable={!inputsDisabled}
          basicSetup={{
            lineNumbers: false,
            foldGutter: false,
            highlightActiveLine: false,
            highlightSelectionMatches: false
          }}
          className={`overflow-hidden rounded-md border bg-canvas ${shouldShowQueryError ? "border-danger" : "border-edge"} ${inputsDisabled ? "opacity-60" : ""}`}
        />
      </div>
      {shouldShowQueryError ? (
        <p role="alert" className="text-danger">
          {t("keyList.searchSyntaxError", { error: queryError })}
        </p>
      ) : null}

      {supportsSavePicker ? (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void handlePickSaveLocation()}
            disabled={inputsDisabled}
            className="btn"
          >
            {t("dump.chooseLocation")}
          </button>
          <span className="min-w-0 truncate text-muted">
            {saveHandleName || t("dump.saveHint")}
          </span>
        </div>
      ) : null}

      {status === "error" ? (
        <p role="alert" className="text-danger">
          {errorMessage || statusLabel}
        </p>
      ) : status === "done" && total === 0 ? (
        <p className="text-muted">{t("dump.empty")}</p>
      ) : status !== "idle" || total > 0 ? (
        <TransferProgress
          texts="dump"
          label={statusLabel}
          progress={progress}
          processed={processed}
          total={total}
          successRate={successRate}
          batchIndex={batchIndex}
          batchCount={batchCount}
        />
      ) : null}
      {status !== "error" && errorMessage ? (
        <p role="alert" className="text-danger">
          {errorMessage}
        </p>
      ) : null}
      {saveMessage ? <p className="text-ok">{saveMessage}</p> : null}
    </Modal>
  );
};

export default DumpExportModal;
