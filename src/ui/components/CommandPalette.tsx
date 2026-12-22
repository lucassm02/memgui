import { KeyboardEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import Modal from "./Modal";
import {
  useConnections,
  useDarkMode,
  useModal,
  useNavigation
} from "@/ui/hooks";
import { getConnectionIdentity } from "@/ui/utils/connectionIdentity";

type Command = { id: string; label: string; hint?: string; run: () => void };

const Palette = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation();
  const { savedConnections, isConnected } = useConnections();
  const { openConnectionModal, openCreateModal, openQueryGuideModal } =
    useModal();
  const { toggleDarkMode } = useDarkMode();
  const { openKeys, openStatistics, connect, disconnect } = useNavigation();
  const [text, setText] = useState("");
  const [selected, setSelected] = useState(0);

  const search = text.trim();
  const actions: Command[] = [
    ...(isConnected
      ? [
          { id: "keys", label: t("nav.keys"), run: () => openKeys() },
          {
            id: "statistics",
            label: t("header.stats"),
            run: () => void openStatistics()
          },
          {
            id: "create",
            label: t("createKeyModal.title"),
            run: openCreateModal
          },
          {
            id: "guide",
            label: t("queryGuide.title"),
            run: openQueryGuideModal
          },
          { id: "disconnect", label: t("header.disconnect"), run: disconnect }
        ]
      : []),
    ...savedConnections.map((connection) => ({
      id: getConnectionIdentity(connection),
      label: connection.name,
      hint: `${connection.ssh?.host ?? connection.host}:${connection.port}`,
      run: () => void connect(connection)
    })),
    {
      id: "connection",
      label: t("connectionModal.title"),
      run: () => openConnectionModal()
    },
    { id: "theme", label: t("header.theme"), run: toggleDarkMode }
  ];
  const commands = actions.filter(({ label, hint }) =>
    `${label} ${hint ?? ""}`.toLowerCase().includes(search.toLowerCase())
  );
  if (isConnected && search) {
    commands.push({
      id: "search",
      label: t("palette.searchKeys", { text: search }),
      run: () => openKeys(`key contains ${JSON.stringify(search)} limit 50`)
    });
  }

  const run = (command?: Command) => {
    if (!command) return;
    onClose();
    command.run();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      run(commands[selected]);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : commands.length - 1;
      setSelected((selected + step) % Math.max(commands.length, 1));
    }
  };

  return (
    <Modal title={t("palette.placeholder")} onClose={onClose} width="max-w-lg">
      <input
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={
          commands[selected] ? `palette-${selected}` : undefined
        }
        aria-label={t("palette.placeholder")}
        spellCheck={false}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setSelected(0);
        }}
        onKeyDown={handleKeyDown}
        className="input shrink-0"
      />
      <ul
        id="palette-list"
        role="listbox"
        className="-mx-2 max-h-80 overflow-y-auto"
      >
        {commands.map((command, index) => (
          <li
            key={command.id}
            id={`palette-${index}`}
            role="option"
            aria-selected={index === selected}
            ref={(item) => {
              if (index === selected)
                item?.scrollIntoView({ block: "nearest" });
            }}
            onMouseMove={() => setSelected(index)}
            onClick={() => run(command)}
            className={`flex cursor-pointer justify-between gap-4 rounded-md px-2.5 py-[7px] ${index === selected ? "bg-selected" : ""}`}
          >
            <span className="truncate">{command.label}</span>
            <span className="shrink-0 font-mono text-muted">
              {command.hint}
            </span>
          </li>
        ))}
        {commands.length === 0 ? (
          <li className="px-2.5 py-[7px] text-muted">{t("palette.empty")}</li>
        ) : null}
      </ul>
    </Modal>
  );
};

const CommandPalette = () => {
  const [isOpen, setIsOpen] = useState(false);
  const { t } = useTranslation();

  // Opening it over another dialog would let its actions hide the work there.
  const open = () => {
    if (!document.querySelector("[role=dialog]")) setIsOpen(true);
  };

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        open();
      }
    };
    // Captures, since the editor has its own Ctrl K on macOS.
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="flex h-7 w-[200px] lg:w-[300px] items-center justify-between gap-4 rounded-md border border-edge bg-control px-2.5 text-muted hover:border-muted"
      >
        <span className="truncate">{t("palette.placeholder")}</span>
        <span className="shrink-0 font-mono">Ctrl K</span>
      </button>
      {isOpen ? <Palette onClose={() => setIsOpen(false)} /> : null}
    </>
  );
};

export default CommandPalette;
