import { isTauri } from "@tauri-apps/api/core";
import { ReactNode, useEffect, useState } from "react";
import { ElectronContext } from "../contexts/ElectronContext";
import { Electron } from "@/ui/@types/global";
import { createElectronShim } from "@/ui/services/tauriWindow";

export const ElectronProvider = ({ children }: { children: ReactNode }) => {
  const [electron, setElectron] = useState<Electron | null>(null);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (typeof window.require === "function") {
      const electron = window.require("electron");
      setElectron(electron);
      setEnabled(true);
    } else if (isTauri()) {
      setElectron(createElectronShim());
      setEnabled(true);
    }
  }, []);

  function getInstance(): Electron | null {
    return electron;
  }

  return (
    <ElectronContext.Provider value={{ enabled, getInstance }}>
      {children}
    </ElectronContext.Provider>
  );
};
