import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import ReactMarkdown, { Components } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

import { useElectron } from "../hooks/useElectron";

type UpdatePayload = {
  version?: string;
  releaseName?: string;
  releaseDate?: string | number;
  releaseNotes?: string;
  message?: string;
};

type UpdateStatus = "available" | "downloaded" | "error";

type UpdateState = {
  status: UpdateStatus;
  payload: UpdatePayload;
};

const UpdateNotice = () => {
  const { enabled, getInstance } = useElectron();
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const [showErrorDetails, setShowErrorDetails] = useState(false);
  const [showReleaseNotes, setShowReleaseNotes] = useState(false);

  const showError = (error: unknown) =>
    setUpdateState({
      status: "error",
      payload: {
        message: (error as { message?: string })?.message ?? String(error)
      }
    });

  useEffect(() => {
    if (!isTauri()) return;

    const update = async () => {
      // Being offline is not worth a warning at every start.
      const payload = await invoke<UpdatePayload | null>("update_check").catch(
        console.warn
      );
      if (!payload) return;
      setUpdateState({ status: "available", payload });
      await invoke("update_download");
      setUpdateState({ status: "downloaded", payload });
    };
    update().catch(showError);
  }, []);

  useEffect(() => {
    if (!enabled || isTauri()) return;

    const electron = getInstance();
    if (!electron) return;

    const handleAvailable = (
      _event: Electron.IpcRendererEvent,
      payload: UpdatePayload
    ) => {
      setUpdateState((prev) => {
        const nextPayload =
          payload?.releaseNotes || !prev?.payload?.releaseNotes
            ? payload
            : { ...payload, releaseNotes: prev.payload.releaseNotes };
        return { status: "available", payload: nextPayload };
      });
    };

    const handleDownloaded = (
      _event: Electron.IpcRendererEvent,
      payload: UpdatePayload
    ) => {
      setUpdateState((prev) => {
        const nextPayload =
          payload?.releaseNotes || !prev?.payload?.releaseNotes
            ? payload
            : { ...payload, releaseNotes: prev.payload.releaseNotes };
        return { status: "downloaded", payload: nextPayload };
      });
    };

    const handleError = (
      _event: Electron.IpcRendererEvent,
      payload: UpdatePayload
    ) => {
      setUpdateState({
        status: "error",
        payload: {
          message: payload?.message ?? "Falha ao buscar atualização"
        }
      });
    };

    electron.ipcRenderer.on("auto-update-available", handleAvailable);
    electron.ipcRenderer.on("auto-update-downloaded", handleDownloaded);
    electron.ipcRenderer.on("auto-update-error", handleError);

    return () => {
      electron.ipcRenderer.removeListener(
        "auto-update-available",
        handleAvailable
      );
      electron.ipcRenderer.removeListener(
        "auto-update-downloaded",
        handleDownloaded
      );
      electron.ipcRenderer.removeListener("auto-update-error", handleError);
    };
  }, [enabled, getInstance]);

  const status = updateState?.status ?? null;
  const description =
    status === "downloaded"
      ? "Download concluído. Reinicie para aplicar a atualização."
      : status === "available"
        ? "Baixando em segundo plano, você pode continuar usando o app."
        : (updateState?.payload?.message ?? "Falha ao verificar atualização.");

  const releaseNotes = useMemo(() => {
    if (!updateState?.payload?.releaseNotes) return "";
    return updateState.payload.releaseNotes.trim();
  }, [updateState?.payload?.releaseNotes]);

  const versionLabel = useMemo(() => {
    const { payload } = updateState || {};
    if (!payload) return "";
    return payload.releaseName || payload.version || "";
  }, [updateState]);

  const releaseDateLabel = useMemo(() => {
    const rawDate = updateState?.payload?.releaseDate;
    if (!rawDate) return "";
    const parsed = new Date(rawDate);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleDateString();
  }, [updateState?.payload?.releaseDate]);

  const markdownComponents = useMemo<Components>(() => {
    return {
      a: ({ node, className, ...props }) => (
        <a
          {...props}
          className={`underline link ${className ?? ""}`.trim()}
          target="_blank"
          rel="noreferrer"
        />
      ),
      ul: ({ node, className, ...props }) => (
        <ul
          {...props}
          className={`list-disc pl-5 space-y-1 ${className ?? ""}`.trim()}
        />
      ),
      ol: ({ node, className, ...props }) => (
        <ol
          {...props}
          className={`list-decimal pl-5 space-y-1 ${className ?? ""}`.trim()}
        />
      ),
      h1: ({ node, className, ...props }) => (
        <h1
          {...props}
          className={`text-sm font-semibold ${className ?? ""}`.trim()}
        />
      ),
      h2: ({ node, className, ...props }) => (
        <h2
          {...props}
          className={`text-sm font-semibold ${className ?? ""}`.trim()}
        />
      ),
      h3: ({ node, className, ...props }) => (
        <h3
          {...props}
          className={`text-sm font-semibold ${className ?? ""}`.trim()}
        />
      ),
      code: ({ node, inline, className, children, ...props }) =>
        inline ? (
          <code
            {...props}
            className={`rounded px-1 py-0.5 text-xs font-mono bg-selected ${
              className ?? ""
            }`.trim()}
          >
            {children}
          </code>
        ) : (
          <code
            {...props}
            className={`text-xs font-mono ${className ?? ""}`.trim()}
          >
            {children}
          </code>
        ),
      pre: ({ node, className, children, ...props }) => (
        <pre
          {...props}
          className={`overflow-x-auto rounded-md border p-2 text-xs font-mono border-line bg-canvas ${
            className ?? ""
          }`.trim()}
        >
          {children}
        </pre>
      )
    };
  }, []);

  const summaryMessage = useMemo(() => {
    if (status !== "error") return description;
    if (!description) return "";
    const firstLine = description.split(/\r?\n/)[0] ?? "";
    if (firstLine.length <= 220) return firstLine;
    return `${firstLine.slice(0, 220)}…`;
  }, [status, description]);

  if (!updateState) return null;

  const handleDismiss = () => {
    setUpdateState(null);
    setIsInstalling(false);
    setShowErrorDetails(false);
    setShowReleaseNotes(false);
  };

  const handleInstall = () => {
    if (isTauri()) {
      setIsInstalling(true);
      invoke("update_install").catch((error) => {
        setIsInstalling(false);
        showError(error);
      });
      return;
    }
    const electron = getInstance();
    if (!electron) return;
    setIsInstalling(true);
    electron.ipcRenderer.send("auto-update-install");
  };

  const canShowReleaseNotes = status !== "error" && Boolean(releaseNotes);

  return (
    <div className="fixed top-14 right-4 z-[70] w-[28rem] max-w-[calc(100%-1.5rem)]">
      <div
        className={`border shadow-2xl rounded-[10px] border-edge bg-dialog p-4`}
        style={{ WebkitAppRegion: "no-drag" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-semibold">
              {status === "downloaded"
                ? "Atualização pronta para instalar"
                : status === "available"
                  ? "Nova versão disponível"
                  : "Atualização falhou"}
              {versionLabel && ` • ${versionLabel}`}
            </div>
            <p className={`text-xs leading-relaxed text-soft`}>
              {status === "error" ? summaryMessage : description}
            </p>
            {releaseDateLabel && (
              <p className={`text-[11px] text-muted`}>
                Publicado em {releaseDateLabel}
              </p>
            )}
          </div>

          <button
            onClick={handleDismiss}
            className={`p-1 text-muted hover:text-fg`}
            aria-label="Fechar aviso de atualização"
          >
            ×
          </button>
        </div>

        {canShowReleaseNotes && showReleaseNotes && (
          <div
            className={`mt-3 border rounded-lg max-h-48 overflow-auto border-line bg-canvas`}
          >
            <div className="p-3 text-sm leading-relaxed space-y-2">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeRaw, rehypeSanitize]}
                components={markdownComponents}
              >
                {releaseNotes}
              </ReactMarkdown>
            </div>
          </div>
        )}

        {status === "error" && showErrorDetails && description && (
          <div
            className={`mt-3 border rounded-lg max-h-48 overflow-auto text-sm whitespace-pre-wrap leading-relaxed border-line bg-canvas`}
          >
            <div className="p-3">{description}</div>
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          {canShowReleaseNotes && (
            <button
              onClick={() => setShowReleaseNotes((prev) => !prev)}
              className="btn"
            >
              {showReleaseNotes ? "Ocultar release notes" : "Ver release notes"}
            </button>
          )}
          {status === "downloaded" ? (
            <>
              <button onClick={handleDismiss} className="btn">
                Depois
              </button>
              <button
                onClick={handleInstall}
                className="btn btn-primary"
                disabled={isInstalling}
              >
                {isInstalling ? "Reiniciando..." : "Instalar agora"}
              </button>
            </>
          ) : status === "available" ? (
            <div className={`px-3 py-1.5 text-xs text-muted`}>
              Baixando atualização...
            </div>
          ) : (
            <div className="flex gap-2">
              {description && description.length > summaryMessage.length && (
                <button
                  onClick={() => setShowErrorDetails((prev) => !prev)}
                  className="btn"
                >
                  {showErrorDetails ? "Ocultar detalhes" : "Ver detalhes"}
                </button>
              )}
              <button onClick={handleDismiss} className="btn">
                Fechar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default UpdateNotice;
