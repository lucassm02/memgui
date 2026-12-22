import { useState } from "react";
import { useTranslation } from "react-i18next";

import Modal from "./Modal";
import { useModal, useStorage } from "@/ui/hooks";

type StorageSecurityModalProps = {
  isOpen: boolean;
  onClose: () => void;
};

const StorageSecurityForm = ({ onClose }: { onClose: () => void }) => {
  const { showAlert, showConfirm, showLoading, dismissLoading } = useModal();
  const { encryptionEnabled, enableEncryption, disableEncryption } =
    useStorage();
  const { t } = useTranslation();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  const resetFields = () => {
    setPassword("");
    setConfirm("");
  };

  const handleEnable = async () => {
    if (!password) {
      showAlert(t("storageSecurity.errors.passwordRequired"), "warning");
      return;
    }

    if (password !== confirm) {
      showAlert(t("storageSecurity.errors.passwordMismatch"), "warning");
      return;
    }

    showLoading();
    const ok = await enableEncryption(password);
    dismissLoading();

    if (!ok) {
      showAlert(t("storageSecurity.errors.enableFailed"), "error");
      return;
    }

    resetFields();
    showAlert(t("storageSecurity.success.enabled"), "success");
  };

  const handleDisable = async () => {
    if (!password) {
      showAlert(t("storageSecurity.errors.passwordRequired"), "warning");
      return;
    }

    showConfirm({
      message: t("storageSecurity.disableConfirm"),
      type: "warning",
      confirmLabel: t("storageSecurity.disableButton"),
      onConfirm: async () => {
        showLoading();
        const ok = await disableEncryption(password);
        dismissLoading();
        if (!ok) {
          showAlert(t("storageSecurity.errors.disableFailed"), "error");
          return;
        }
        resetFields();
        showAlert(t("storageSecurity.success.disabled"), "success");
      }
    });
  };

  const passwordField = (
    label: string,
    value: string,
    onChange: (value: string) => void
  ) => (
    <label className="field">
      {t(`storageSecurity.${label}Label`)}
      <input
        type="password"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t(`storageSecurity.${label}Placeholder`)}
        className="input"
      />
    </label>
  );

  return (
    <Modal
      title={t("storageSecurity.title")}
      onClose={onClose}
      width="max-w-md"
      onSubmit={(event) => {
        event.preventDefault();
        // The dialog opens from other forms: React would also submit them.
        event.stopPropagation();
        void (encryptionEnabled ? handleDisable() : handleEnable());
      }}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn btn-ghost">
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            className={`btn ${encryptionEnabled ? "btn-danger" : "btn-primary"}`}
          >
            {t(
              encryptionEnabled
                ? "storageSecurity.disableButton"
                : "storageSecurity.enableButton"
            )}
          </button>
        </>
      }
    >
      {encryptionEnabled ? (
        <p className="text-ok">● {t("storageSecurity.statusEnabled")}</p>
      ) : null}
      <p className="leading-5 text-muted">
        {t("storageSecurity.description")}{" "}
        {encryptionEnabled ? null : t("storageSecurity.sshInfo")}
      </p>
      {passwordField("password", password, setPassword)}
      {encryptionEnabled ? null : passwordField("confirm", confirm, setConfirm)}
    </Modal>
  );
};

const StorageSecurityModal = ({
  isOpen,
  onClose
}: StorageSecurityModalProps) =>
  isOpen ? <StorageSecurityForm onClose={onClose} /> : null;

export default StorageSecurityModal;
