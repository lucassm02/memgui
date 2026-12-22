import { invoke, isTauri } from "@tauri-apps/api/core";

type Message = Record<string, unknown> & { type: string };
type ImportItem = { key: string; value: string; timeUntilExpiration?: number };
type Send = (message: Message) => void;
type Transfer = {
  receive: (message: Message, send: Send, isOpen: () => boolean) => unknown;
  /** Runs once, after the socket closes and nothing else is running. */
  finish?: () => Promise<void>;
};

const BATCH_SIZE = 50;

const errorMessage = (error: unknown) =>
  typeof error === "string"
    ? error
    : ((error as { message?: string })?.message ?? "");

const percent = (part: number, total: number) =>
  Math.min(100, Math.round((part / total) * 100));

const createDump = (id: string): Transfer => ({
  receive: async (message, send, isOpen) => {
    if (message.type !== "prefetch" && message.type !== "start") return;
    const startedAt = Date.now();
    const { query = "" } = (message.filters ?? {}) as { query?: string };
    const keys = await invoke<unknown[]>("dump_select", { id, query });
    const total = keys.length;
    const sizes = {
      total,
      batchSize: BATCH_SIZE,
      batchCount: Math.ceil(total / BATCH_SIZE)
    };
    if (message.type === "prefetch") {
      send({ type: "dump-prefetch", ...sizes });
      return;
    }

    send({ type: "dump-start", ...sizes });
    let processed = 0;
    let successCount = 0;
    while (processed < total) {
      const batch = keys.slice(processed, processed + BATCH_SIZE);
      const items = await invoke<unknown[]>("dump_read", { id, keys: batch });
      if (!isOpen()) return;
      processed += batch.length;
      successCount += items.length;
      send({
        type: "dump-batch",
        items,
        batchIndex: Math.ceil(processed / BATCH_SIZE),
        batchCount: sizes.batchCount,
        processed,
        total,
        successCount,
        failureCount: processed - successCount,
        progress: percent(processed, total),
        successRate: percent(successCount, total)
      });
    }
    send({
      type: "dump-complete",
      total,
      processed,
      successCount,
      failureCount: total - successCount,
      durationMs: Date.now() - startedAt
    });
  }
});

const createImport = (id: string): Transfer => {
  let imported: string[] = [];
  let total = 0;
  let processed = 0;
  let successCount = 0;
  let startedAt = 0;

  const finish = async () => {
    const keys = imported;
    imported = [];
    if (keys.length > 0) {
      await invoke("import_finish", { id, keys });
    }
  };

  return {
    finish,
    receive: async (message, send) => {
      if (message.type === "start") {
        startedAt = Date.now();
        total = Number(message.total);
        const batchCount = Math.ceil(total / BATCH_SIZE);
        send({
          type: "import-start",
          total,
          batchSize: BATCH_SIZE,
          batchCount
        });
        return;
      }
      if (message.type !== "batch") return;

      const items = message.items as ImportItem[];
      const keys = await invoke<string[]>("import_batch", { id, items });
      imported.push(...keys);
      processed += items.length;
      successCount += keys.length;
      const counts = {
        total,
        processed,
        successCount,
        failureCount: processed - successCount
      };
      if (processed >= total) {
        await finish();
      }
      send({
        type: "import-batch",
        ...counts,
        batchIndex: Math.ceil(processed / BATCH_SIZE),
        batchCount: Math.ceil(total / BATCH_SIZE),
        progress: percent(processed, total),
        successRate: percent(successCount, total)
      });
      if (processed >= total) {
        const durationMs = Date.now() - startedAt;
        send({ type: "import-complete", ...counts, durationMs });
      }
    }
  };
};

/** The part of `WebSocket` the modals use, on top of the Rust commands. */
class CommandSocket {
  readyState: number = WebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private transfer: Transfer,
    private errorType: string
  ) {
    // Later, so the caller can set the handlers.
    setTimeout(() => {
      if (this.readyState !== WebSocket.CONNECTING) return;
      this.readyState = WebSocket.OPEN;
      this.onopen?.();
    }, 0);
  }

  private isOpen = () => this.readyState === WebSocket.OPEN;

  private emit = (message: Message) => {
    if (this.isOpen()) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
  };

  send(data: string) {
    this.queue = this.queue.then(async () => {
      if (!this.isOpen()) return;
      try {
        await this.transfer.receive(JSON.parse(data), this.emit, this.isOpen);
      } catch (error) {
        this.emit({ type: this.errorType, message: errorMessage(error) });
      }
    });
  }

  close() {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    this.onclose?.({ code: 1000 });
    this.queue = this.queue
      .then(() => this.transfer.finish?.())
      .catch((error) => console.error(error));
  }
}

const resolveWsUrl = (path: string, connectionId: string) => {
  const origin = window.location.origin;
  const hasOrigin = origin && origin !== "null";
  const host = window.location.host;
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  if (!hasOrigin && !host) {
    return null;
  }
  const base = hasOrigin ? origin : `${protocol}://${host}`;
  const wsBase = base.startsWith("http") ? base.replace(/^http/, "ws") : base;
  return `${wsBase}${path}?connectionId=${encodeURIComponent(connectionId)}`;
};

/** Exports or imports through the HTTP server in Electron, and Rust in Tauri. */
export const openTransferSocket = (
  kind: "dump" | "import",
  connectionId: string
): WebSocket | null => {
  if (isTauri()) {
    const transfer = kind === "dump" ? createDump : createImport;
    const socket = new CommandSocket(transfer(connectionId), `${kind}-error`);
    return socket as unknown as WebSocket;
  }
  const url = resolveWsUrl(`/ws/${kind}`, connectionId);
  return url ? new WebSocket(url) : null;
};
