import { useState } from "react";
import { useTranslation } from "react-i18next";

import Modal from "./Modal";
import { useStorage } from "@/ui/hooks";

const StorageUnlockModal = () => {
  const { encryptionEnabled, storageLocked, setStoragePassword } = useStorage();
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!encryptionEnabled || !storageLocked) {
    return null;
  }

  const handleUnlock = async () => {
    setError("");
    if (!password) {
      setError(t("storageSecurity.errors.passwordRequired"));
      return;
    }

    setIsSubmitting(true);
    const ok = await setStoragePassword(password);
    setIsSubmitting(false);

    if (!ok) {
      setError(t("storageSecurity.errors.invalidPassword"));
      return;
    }

    setPassword("");
  };

  return (
    <Modal
      title={t("storageSecurity.statusLocked")}
      width="max-w-md"
      layer="z-[70]"
      onSubmit={(event) => {
        event.preventDefault();
        void handleUnlock();
      }}
      footer={
        <button
          type="submit"
          disabled={isSubmitting}
          className="btn btn-primary"
        >
          {t(isSubmitting ? "common.loading" : "storageSecurity.unlockButton")}
        </button>
      }
    >
      <p className="text-muted">{t("storageSecurity.description")}</p>
      <label className="field">
        {t("storageSecurity.passwordLabel")}
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder={t("storageSecurity.passwordPlaceholder")}
          className="input"
        />
      </label>
      {error ? (
        <p role="alert" className="text-danger">
          {error}
        </p>
      ) : null}
    </Modal>
  );
};

export default StorageUnlockModal;
