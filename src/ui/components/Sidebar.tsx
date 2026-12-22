import {
  LinkSlashIcon,
  PencilSquareIcon,
  TrashIcon
} from "@heroicons/react/24/outline";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";

import StorageSecurityModal from "./StorageSecurityModal";
import { Connection } from "@/ui/contexts";
import {
  useConnections,
  useModal,
  useNavigation,
  useStorage
} from "@/ui/hooks";
import {
  getConnectionIdentity,
  isSameConnection
} from "@/ui/utils/connectionIdentity";

const ITEM = "w-full truncate rounded-md px-2.5 py-[7px] text-left";
const ICON_BUTTON = "p-1 text-muted hover:text-fg";

const Sidebar = () => {
  const {
    savedConnections,
    handleDeleteConnection,
    currentConnection,
    isConnected
  } = useConnections();
  const { openConnectionModal, showConfirm } = useModal();
  const { encryptionEnabled } = useStorage();
  const { openKeys, openStatistics, connect, disconnect } = useNavigation();
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const [securityIsOpen, setSecurityIsOpen] = useState(false);

  const sortedConnections = useMemo(
    () =>
      [...savedConnections].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
      ),
    [savedConnections]
  );

  const confirmDelete = (connection: Connection) =>
    showConfirm({
      title: t("connectionList.deleteTitle"),
      message: t("connectionList.deleteMessage", { name: connection.name }),
      confirmLabel: t("common.delete"),
      type: "error",
      onConfirm: () => handleDeleteConnection(connection)
    });

  const screens = [
    { path: "/panel", label: t("nav.keys"), open: () => openKeys() },
    {
      path: "/statistics",
      label: t("header.stats"),
      open: () => void openStatistics()
    }
  ];

  return (
    <nav className="flex w-52 shrink-0 flex-col gap-1 border-r border-line bg-panel px-2 py-3">
      {screens.map(({ path, label, open }) => (
        <button
          key={path}
          type="button"
          disabled={!isConnected}
          aria-current={pathname === path ? "page" : undefined}
          onClick={() => {
            if (pathname !== path) open();
          }}
          className={`${ITEM} disabled:cursor-not-allowed disabled:opacity-50 ${pathname === path ? "bg-selected text-fg" : "text-soft hover:text-fg"}`}
        >
          {label}
        </button>
      ))}

      <h2 className="px-2.5 pt-[18px] pb-1.5 text-[11px] font-semibold text-muted uppercase">
        {t("connectionList.title")}
      </h2>

      <div className="flex min-h-0 flex-col gap-1 overflow-y-auto">
        {sortedConnections.length === 0 ? (
          <p className="px-2.5 py-[7px] text-muted">
            {t("connectionList.empty")}
          </p>
        ) : null}
        {sortedConnections.map((connection) => {
          const isActive =
            isConnected && isSameConnection(connection, currentConnection);
          return (
            <div
              key={getConnectionIdentity(connection)}
              className={`group flex shrink-0 items-center rounded-md border ${isActive ? "border-edge" : "border-transparent text-soft hover:text-fg"}`}
            >
              <button
                type="button"
                onClick={() => void connect(connection)}
                title={`${connection.name} · ${connection.ssh?.host ?? connection.host}:${connection.port}`}
                className={`${ITEM} min-w-0 flex-1`}
              >
                <span className={isActive ? "text-ok" : ""}>
                  {isActive ? "●" : "○"}
                </span>{" "}
                {connection.name}
                {connection.ssh ? " · SSH" : ""}
              </button>
              {isActive ? (
                <button
                  type="button"
                  onClick={disconnect}
                  aria-label={t("header.disconnect")}
                  title={t("header.disconnect")}
                  className={`${ICON_BUTTON} mr-1`}
                >
                  <LinkSlashIcon className="h-4 w-4" />
                </button>
              ) : (
                <div className="mr-1 hidden group-focus-within:flex group-hover:flex">
                  <button
                    type="button"
                    onClick={() => openConnectionModal(connection)}
                    aria-label={`${t("connectionList.edit")}: ${connection.name}`}
                    title={t("connectionList.edit")}
                    className={ICON_BUTTON}
                  >
                    <PencilSquareIcon className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => confirmDelete(connection)}
                    aria-label={`${t("common.delete")}: ${connection.name}`}
                    title={t("common.delete")}
                    className={ICON_BUTTON}
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => openConnectionModal()}
        className={`${ITEM} link shrink-0`}
      >
        + {t("connectionModal.title")}
      </button>

      <button
        type="button"
        onClick={() => setSecurityIsOpen(true)}
        title={t("storageSecurity.title")}
        className="mt-auto shrink-0 p-2.5 text-left text-muted hover:text-fg"
      >
        {encryptionEnabled
          ? t("storageSecurity.localEncrypted")
          : t("storageSecurity.localPlain")}
      </button>
      <StorageSecurityModal
        isOpen={securityIsOpen}
        onClose={() => setSecurityIsOpen(false)}
      />
    </nav>
  );
};

export default Sidebar;
