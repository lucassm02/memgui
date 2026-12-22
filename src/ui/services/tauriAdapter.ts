import { invoke } from "@tauri-apps/api/core";
import { AxiosAdapter, AxiosError, AxiosResponse } from "axios";

type CommandError = {
  code: string;
  message: string;
  fingerprint?: string;
  expectedFingerprint?: string;
};

const STATUS_BY_CODE: Record<string, number> = {
  invalid_input: 400,
  invalid_query: 400,
  connection_not_found: 401,
  key_not_found: 404,
  item_not_found: 404,
  storage_locked: 401,
  SSH_HOST_KEY_UNVERIFIED: 409,
  SSH_HOST_KEY_MISMATCH: 409,
  connection_lost: 503,
  not_implemented: 501
};

const KEY_PATH = "/keys/";
const STORAGE_PATH = "/storages/";

const callCommand = async (
  method: string,
  url: string,
  id: string,
  params: Record<string, unknown>,
  data: unknown,
  password: string
) => {
  switch (`${method} ${url}`) {
    case "post /connections":
      return invoke("connection_create", { connection: data });
    case "get /connections":
      return invoke("connection_status", { id });
    case "delete /connections":
      return invoke("connection_delete", { id });
    case "get /keys":
      return invoke("keys_list", { id, query: "", ...params });
    case "get /keys/count":
      return { count: await invoke("keys_count", { id }) };
    case "post /keys":
      return invoke("key_set", { id, ...(data as object) });
    case "delete /keys":
      return invoke("keys_flush", { id });
    case "get /storages":
      return { items: await invoke("storage_list", { password }) };
    case "post /storages":
      return invoke("storage_put", { password, ...(data as object) });
    case "get /storages/encryption":
      return { enabled: await invoke("storage_encryption_enabled") };
    case "post /storages/encryption":
      return {
        enabled: await invoke(
          "storage_set_encryption",
          data as Record<string, unknown>
        )
      };
  }

  if (url.startsWith(KEY_PATH)) {
    const key = url.slice(KEY_PATH.length);
    if (method === "get") {
      return { key, value: await invoke("key_get", { id, key }) };
    }
    if (method === "delete") {
      return invoke("key_delete", { id, key });
    }
  }

  if (url.startsWith(STORAGE_PATH)) {
    const key = url.slice(STORAGE_PATH.length);
    if (method === "get") {
      const value = await invoke("storage_get", { password, key });
      return { item: { key, value } };
    }
    if (method === "delete") {
      return invoke("storage_delete", { password, key });
    }
  }

  const error: CommandError = {
    code: "not_implemented",
    message: `${method} ${url} is not implemented`
  };
  throw error;
};

/**
 * Sends API requests to the Rust backend instead of the HTTP server, so callers
 * work the same in Tauri and in Electron while the migration is in progress.
 */
export const tauriAdapter: AxiosAdapter = async (config) => {
  const respond = (status: number, data: unknown): AxiosResponse => ({
    data,
    status,
    statusText: "",
    headers: {},
    config
  });

  try {
    const data = await callCommand(
      (config.method ?? "get").toLowerCase(),
      config.url ?? "",
      String(config.headers.get("X-Connection-ID") ?? ""),
      config.params ?? {},
      typeof config.data === "string" ? JSON.parse(config.data) : config.data,
      String(config.headers.get("X-Storage-Password") ?? "")
    );
    return respond(200, data);
  } catch (error) {
    // Invalid arguments are rejected by Tauri itself, with a plain string.
    const { code, message, ...details }: CommandError =
      typeof error === "string"
        ? { code: "invalid_input", message: error }
        : (error as CommandError);
    throw new AxiosError(
      message,
      code,
      config,
      undefined,
      respond(STATUS_BY_CODE[code] ?? 500, { code, error: message, ...details })
    );
  }
};
