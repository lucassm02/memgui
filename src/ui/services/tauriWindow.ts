import { getCurrentWindow } from "@tauri-apps/api/window";
import { Electron } from "@/ui/@types/global";

type Listener = () => void;

/**
 * Offers the part of Electron's `ipcRenderer` the UI uses for window controls.
 * The auto-update channels are accepted but never fire: Tauri has its own updater.
 */
export const createElectronShim = (): Electron => {
  const listeners = new Map<string, Set<Listener>>();
  const appWindow = getCurrentWindow();

  const actions: Record<string, () => Promise<void>> = {
    "window-close": () => appWindow.close(),
    "window-minimize": () => appWindow.minimize(),
    "window-maximize": () => appWindow.maximize(),
    "window-unmaximize": () => appWindow.unmaximize()
  };

  void appWindow.onResized(async () => {
    const channel = (await appWindow.isMaximized())
      ? "window-maximized"
      : "window-unmaximized";
    listeners.get(channel)?.forEach((listener) => listener());
  });

  const ipcRenderer = {
    send: (channel: string) => void actions[channel]?.(),
    on: (channel: string, listener: Listener) => {
      listeners.set(
        channel,
        (listeners.get(channel) ?? new Set()).add(listener)
      );
    },
    removeListener: (channel: string, listener: Listener) => {
      listeners.get(channel)?.delete(listener);
    },
    removeAllListeners: (channel: string) => {
      listeners.delete(channel);
    }
  };

  return { ipcRenderer } as unknown as Electron;
};
