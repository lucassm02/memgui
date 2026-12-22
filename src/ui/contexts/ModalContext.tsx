import { createContext } from "react";
import { Connection } from "./ConnectionsContext";

type Key = {
  key: string;
  value: string;
  size: number;
  timeUntilExpiration?: number;
};

export type AlertType = "error" | "success" | "warning";

export type AlertAction = { label: string; onClick: () => void };

export interface ModalContextType {
  openEditModal: (itemToEdit: Key) => void;
  closeEditModal: () => void;
  showConfirm: (params: {
    message: string;
    onConfirm: () => void | Promise<void>;
    onCancel?: () => void | Promise<void>;
    type?: AlertType;
    title?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    extraAction?: AlertAction;
  }) => void;
  openCreateModal: () => void;
  closeCreateModal: () => void;
  openConnectionModal: (connectionToEdit?: Connection | null) => void;
  openSetupGuideModal: () => void;
  openQueryGuideModal: () => void;
  closeConnectionModal: () => void;
  closeSetupGuideModal: () => void;
  closeQueryGuideModal: () => void;
  showLoading: () => void;
  dismissLoading: () => void;
  showAlert: (message: string, type?: AlertType) => void;
  dismissAlert: () => void;
  setupGuideModalIsOpen: boolean;
  queryGuideModalIsOpen: boolean;
  createModalIsOpen: boolean;
  editModalIsOpen: boolean;
  connectionModalIsOpen: boolean;
  alertModalIsOpen: boolean;
  alertModalMessage: string;
  alertModalType: AlertType;
  alertModalMode: "alert" | "confirm";
  alertModalConfirmLabel: string | null;
  alertModalCancelLabel: string | null;
  alertModalOnConfirm: (() => void | Promise<void>) | null;
  alertModalOnCancel: (() => void | Promise<void>) | null;
  alertModalExtraAction: AlertAction | null;
  alertModalTitle: string | null;
  loadingModalIsOpen: boolean;
  itemToEdit: Key;
  isEditingConnection: boolean;
  connectionToEdit: Connection | null;
}

export const ModalContext = createContext<ModalContextType | undefined>(
  undefined
);
