import {
  MinusIcon,
  MoonIcon,
  Square2StackIcon,
  StopIcon,
  SunIcon,
  XMarkIcon
} from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import CommandPalette from "./CommandPalette";
import {
  useConnections,
  useDarkMode,
  useElectron,
  useLanguage
} from "@/ui/hooks";

const WindowButtons = () => {
  const { enabled, getInstance } = useElectron();
  const [isMaximized, setIsMaximized] = useState(false);
  const ipcRenderer = getInstance()?.ipcRenderer;

  useEffect(() => {
    if (!enabled || !ipcRenderer) return;
    const onMaximized = () => setIsMaximized(true);
    const onUnmaximized = () => setIsMaximized(false);
    ipcRenderer.on("window-maximized", onMaximized);
    ipcRenderer.on("window-unmaximized", onUnmaximized);
    return () => {
      ipcRenderer.removeListener("window-maximized", onMaximized);
      ipcRenderer.removeListener("window-unmaximized", onUnmaximized);
    };
  }, [enabled, ipcRenderer]);

  if (!ipcRenderer) return null;

  const buttonClass =
    "flex h-11 w-11 items-center justify-center text-muted hover:text-fg";

  return (
    <div className="flex">
      <button
        type="button"
        aria-label="Minimize"
        className={`${buttonClass} hover:bg-selected`}
        onClick={() => ipcRenderer.send("window-minimize")}
      >
        <MinusIcon className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label={isMaximized ? "Restore" : "Maximize"}
        className={`${buttonClass} hover:bg-selected`}
        onClick={() => {
          ipcRenderer.send(
            isMaximized ? "window-unmaximize" : "window-maximize"
          );
          setIsMaximized(!isMaximized);
        }}
      >
        {isMaximized ? (
          <Square2StackIcon className="h-4 w-4" />
        ) : (
          <StopIcon className="h-4 w-4" />
        )}
      </button>
      <button
        type="button"
        aria-label="Close"
        className={`${buttonClass} hover:bg-[#b62f2a] hover:!text-white`}
        onClick={() => ipcRenderer.send("window-close")}
      >
        <XMarkIcon className="h-4 w-4" />
      </button>
    </div>
  );
};

const Header = () => {
  const { currentConnection, isConnected } = useConnections();
  const { darkMode, toggleDarkMode } = useDarkMode();
  const { language, changeLanguage, supported } = useLanguage();
  const { t } = useTranslation();

  const address = `${currentConnection.ssh?.host ?? currentConnection.host}:${currentConnection.port}`;

  return (
    <header
      data-tauri-drag-region
      style={{ WebkitAppRegion: "drag" }}
      className="grid h-11 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 border-b border-line bg-panel pl-3 select-none"
    >
      <div
        data-tauri-drag-region
        className="flex min-w-0 items-center gap-3 text-muted [&>*]:pointer-events-none"
      >
        <strong className="font-semibold text-fg">MemGUI</strong>
        {isConnected ? (
          <>
            <span className="truncate">{currentConnection.name}</span>
            <span className="truncate font-mono">{address}</span>
            <span className="shrink-0 text-ok">● {t("header.connected")}</span>
          </>
        ) : null}
      </div>

      <div style={{ WebkitAppRegion: "no-drag" }}>
        <CommandPalette />
      </div>

      <div
        style={{ WebkitAppRegion: "no-drag" }}
        className="flex items-center gap-2 justify-self-end"
      >
        <div className="relative rounded px-1 text-muted focus-within:outline-2 focus-within:outline-link hover:text-fg">
          <span aria-hidden="true">{language.toUpperCase()}</span>
          {/* Only the short code shows; the list has the full names. */}
          <select
            aria-label={t("language.label")}
            title={t("language.label")}
            value={language}
            onChange={(event) => changeLanguage(event.target.value)}
            className="absolute inset-0 w-full opacity-0"
          >
            {supported.map((code) => (
              <option
                key={code}
                value={code}
                className="bg-[Canvas] text-[CanvasText]"
              >
                {t(`language.${code}`)}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={toggleDarkMode}
          aria-label={t("header.theme")}
          title={t("header.theme")}
          className="flex h-7 w-7 items-center justify-center text-muted hover:text-fg"
        >
          {darkMode ? (
            <SunIcon className="h-4 w-4" />
          ) : (
            <MoonIcon className="h-4 w-4" />
          )}
        </button>
        <WindowButtons />
      </div>
    </header>
  );
};

export default Header;
