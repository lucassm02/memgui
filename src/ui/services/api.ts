import { isTauri } from "@tauri-apps/api/core";
import axios from "axios";
import { tauriAdapter } from "./tauriAdapter";

let connectionId = "";
let storagePassword = "";

const api = axios.create({
  baseURL: "/api",
  ...(isTauri() ? { adapter: tauriAdapter } : {})
});

api.interceptors.request.use((config) => {
  if (connectionId && !config.headers["X-Connection-ID"]) {
    config.headers["X-Connection-ID"] = connectionId;
  }
  if (storagePassword) {
    config.headers["X-Storage-Password"] = storagePassword;
  }
  return config;
});

export const setConnectionId = (newConnectionId: string) => {
  connectionId = newConnectionId;
};

export const clearConnectionId = () => {
  connectionId = "";
};

export const setStoragePassword = (password: string) => {
  storagePassword = password;
};

export const clearStoragePassword = () => {
  storagePassword = "";
};

export default api;
