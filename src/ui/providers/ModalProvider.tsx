import { ReactNode, useState } from "react";
import { AlertAction, AlertType, Connection, ModalContext } from "../contexts";

type Key = {
  key: string;
  value: string;
  size: number;
  timeUntilExpiration?: number;
};

export const ModalProvider = ({ children }: { children: ReactNode }) => {
  const [createModalIsOpen, setCreateModalIsOpen] = useState(false);
  const [editModalIsOpen, setEditModalIsOpen] = useState(false);
  const [itemToEdit, setItemToEdit] = useState<Key>({
    key: "",
    value: "",
    size: 0
  });
  const [alertModalIsOpen, setAlertModalIsOpen] = useState(false);
  const [alertModalMessage, setAlertModalMessage] = useState("");
  const [alertModalType, setAlertModalType] = useState<AlertType>("error");
  const [alertModalMode, setAlertModalMode] = useState<"alert" | "confirm">(
    "alert"
  );
  const [alertModalConfirmLabel, setAlertModalConfirmLabel] = useState<
    string | null
  >(null);
  const [alertModalCancelLabel, setAlertModalCancelLabel] = useState<
    string | null
  >(null);
  const [alertModalOnConfirm, setAlertModalOnConfirm] = useState<
    (() => void | Promise<void>) | null
  >(null);
  const [alertModalOnCancel, setAlertModalOnCancel] = useState<
    (() => void | Promise<void>) | null
  >(null);
  const [alertModalExtraAction, setAlertModalExtraAction] =
    useState<AlertAction | null>(null);
  const [alertModalTitle, setAlertModalTitle] = useState<string | null>(null);
  const [loadingModalIsOpen, setLoadingModalIsOpen] = useState(false);
  const [connectionModalIsOpen, setConnectionModalIsOpen] = useState(false);
  const [setupGuideModalIsOpen, setSetupGuideModalIsOpen] = useState(false);
  const [queryGuideModalIsOpen, setQueryGuideModalIsOpen] = useState(false);
  const [connectionToEdit, setConnectionToEdit] = useState<Connection | null>(
    null
  );
  const [isEditingConnection, setIsEditingConnection] = useState(false);

  const openEditModal = (itemToEdit: Key) => {
    setEditModalIsOpen(true);
    setItemToEdit(itemToEdit);
  };

  const closeEditModal = () => {
    setEditModalIsOpen(false);
    setItemToEdit({ key: "", value: "", size: 0 });
  };

  const openCreateModal = () => {
    setCreateModalIsOpen(true);
  };

  const closeCreateModal = () => {
    setCreateModalIsOpen(false);
  };

  const openConnectionModal = (connection?: Connection | null) => {
    const isConnectionObject =
      connection &&
      typeof connection === "object" &&
      "host" in connection &&
      "port" in connection;

    const parsedConnection = isConnectionObject ? connection : null;

    setConnectionToEdit(parsedConnection);
    setIsEditingConnection(!!parsedConnection);
    setConnectionModalIsOpen(true);
  };

  const closeConnectionModal = () => {
    setConnectionModalIsOpen(false);
    setConnectionToEdit(null);
    setIsEditingConnection(false);
  };

  const openSetupGuideModal = () => {
    setSetupGuideModalIsOpen(true);
  };

  const closeSetupGuideModal = () => {
    setSetupGuideModalIsOpen(false);
  };

  const openQueryGuideModal = () => {
    setQueryGuideModalIsOpen(true);
  };

  const closeQueryGuideModal = () => {
    setQueryGuideModalIsOpen(false);
  };

  const showAlert = (message: string, type: AlertType = "error") => {
    setAlertModalIsOpen(true);
    setAlertModalMessage(message);
    setAlertModalType(type);
    setAlertModalMode("alert");
    setAlertModalConfirmLabel(null);
    setAlertModalCancelLabel(null);
    setAlertModalOnConfirm(null);
    setAlertModalOnCancel(null);
    setAlertModalTitle(null);
    setAlertModalExtraAction(null);
  };

  const dismissAlert = () => {
    setAlertModalIsOpen(false);
    setAlertModalMode("alert");
    setAlertModalConfirmLabel(null);
    setAlertModalCancelLabel(null);
    setAlertModalOnConfirm(null);
    setAlertModalOnCancel(null);
    setAlertModalTitle(null);
    setAlertModalExtraAction(null);
  };

  const showConfirm = ({
    message,
    onConfirm,
    onCancel,
    type = "warning",
    title,
    confirmLabel,
    cancelLabel,
    extraAction
  }: {
    message: string;
    onConfirm: () => void | Promise<void>;
    onCancel?: () => void | Promise<void>;
    type?: AlertType;
    title?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    extraAction?: AlertAction;
  }) => {
    setAlertModalIsOpen(true);
    setAlertModalMessage(message);
    setAlertModalType(type);
    setAlertModalMode("confirm");
    setAlertModalOnConfirm(() => onConfirm);
    setAlertModalOnCancel(() => onCancel ?? null);
    setAlertModalTitle(title ?? null);
    setAlertModalExtraAction(extraAction ?? null);
    setAlertModalConfirmLabel(confirmLabel ?? null);
    setAlertModalCancelLabel(cancelLabel ?? null);
  };

  const showLoading = () => {
    setLoadingModalIsOpen(true);
  };

  const dismissLoading = () => {
    setLoadingModalIsOpen(false);
  };

  return (
    <ModalContext.Provider
      value={{
        openCreateModal,
        closeCreateModal,
        closeEditModal,
        openEditModal,
        itemToEdit,
        createModalIsOpen,
        editModalIsOpen,
        showAlert,
        showConfirm,
        dismissAlert,
        alertModalIsOpen,
        alertModalMessage,
        alertModalType,
        alertModalMode,
        alertModalConfirmLabel,
        alertModalCancelLabel,
        alertModalOnConfirm,
        alertModalOnCancel,
        alertModalTitle,
        alertModalExtraAction,
        dismissLoading,
        loadingModalIsOpen,
        showLoading,
        closeConnectionModal,
        connectionModalIsOpen,
        openConnectionModal,
        closeSetupGuideModal,
        openSetupGuideModal,
        setupGuideModalIsOpen,
        openQueryGuideModal,
        closeQueryGuideModal,
        queryGuideModalIsOpen,
        isEditingConnection,
        connectionToEdit
      }}
    >
      {children}
    </ModalContext.Provider>
  );
};
