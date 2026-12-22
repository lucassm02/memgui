import {
  ChangeEvent,
  FormEvent,
  InputHTMLAttributes,
  useEffect,
  useRef,
  useState
} from "react";
import { useTranslation, Trans } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { useConnections } from "../hooks/useConnections";
import { useModal } from "../hooks/useModal";
import { useStorage } from "../hooks/useStorage";
import Modal from "./Modal";
import StorageSecurityModal from "./StorageSecurityModal";
import { Connection } from "@/ui/contexts";

const defaultForm = {
  name: "",
  host: "",
  port: 11211,
  username: "",
  password: "",
  timeout: 30,
  sshEnabled: false,
  authEnabled: false,
  sshHost: "",
  sshPort: 22,
  sshUsername: "",
  sshAuthMethod: "password",
  sshPassword: "",
  sshPrivateKey: "",
  sshHostKeyFingerprint: ""
};

const ConnectionModal = () => {
  const {
    connectionModalIsOpen,
    closeConnectionModal,
    connectionToEdit,
    isEditingConnection,
    showAlert
  } = useModal();
  const {
    handleConnect,
    handleEditConnection,
    handleTestConnection: onTest
  } = useConnections();
  const navigate = useNavigate();
  const { encryptionEnabled } = useStorage();
  const { t } = useTranslation();

  const [formData, setFormData] = useState(defaultForm);
  const [isTesting, setIsTesting] = useState(false);
  const [sshPrivateKeyFileName, setSshPrivateKeyFileName] = useState("");
  const [storageSecurityModalOpen, setStorageSecurityModalOpen] =
    useState(false);
  const [pendingSshEnable, setPendingSshEnable] = useState(false);
  const sshPrivateKeyInputRef = useRef<HTMLInputElement | null>(null);
  const openStorageSecurityModal = (enableAfterUnlock: boolean) => {
    setPendingSshEnable(enableAfterUnlock);
    setStorageSecurityModalOpen(true);
  };
  const handleCloseStorageSecurityModal = () => {
    setStorageSecurityModalOpen(false);
    setPendingSshEnable(false);
  };

  const buildSshConfig = () => {
    if (!formData.sshEnabled) return undefined;

    const authMethod = formData.sshAuthMethod;
    const passwordValue = formData.sshPassword;
    const privateKeyValue = formData.sshPrivateKey.trim();
    const hostKeyFingerprintValue = formData.sshHostKeyFingerprint.trim();
    const hasPassword =
      authMethod === "password" && passwordValue.trim().length > 0;
    const hasPrivateKey =
      authMethod === "privateKey" && privateKeyValue.length > 0;

    return {
      host: formData.sshHost.trim(),
      port: formData.sshPort,
      username: formData.sshUsername.trim(),
      ...(hasPassword ? { password: passwordValue } : {}),
      ...(hasPrivateKey ? { privateKey: privateKeyValue } : {}),
      ...(hostKeyFingerprintValue
        ? { hostKeyFingerprint: hostKeyFingerprintValue }
        : {})
    };
  };

  const isSshAuthMissing =
    formData.sshEnabled &&
    (formData.sshAuthMethod === "privateKey"
      ? !formData.sshPrivateKey.trim()
      : !formData.sshPassword.trim());
  const isAuthMissing =
    formData.authEnabled &&
    (!formData.username.trim() || !formData.password.trim());

  const buildConnectionPayload = (): Omit<Connection, "id"> => {
    const payload: Omit<Connection, "id"> = {
      name: formData.name,
      host: formData.host,
      port: formData.port,
      timeout: formData.timeout,
      ssh: buildSshConfig()
    };

    if (formData.authEnabled) {
      payload.username = formData.username;
      payload.password = formData.password;
    }

    return payload;
  };

  useEffect(() => {
    if (!connectionModalIsOpen) {
      setStorageSecurityModalOpen(false);
      setPendingSshEnable(false);
      setSshPrivateKeyFileName("");
      return;
    }
    if (connectionModalIsOpen && connectionToEdit) {
      const sshConfig = connectionToEdit.ssh;
      const authEnabled = !!(
        connectionToEdit.username || connectionToEdit.password
      );
      setFormData({
        name: connectionToEdit.name,
        host: connectionToEdit.host,
        port: connectionToEdit.port,
        username: connectionToEdit.username ?? "",
        password: connectionToEdit.password ?? "",
        timeout: connectionToEdit.timeout ?? defaultForm.timeout,
        sshEnabled: !!sshConfig,
        authEnabled,
        sshHost: sshConfig?.host ?? (sshConfig ? connectionToEdit.host : ""),
        sshPort: sshConfig?.port ?? defaultForm.sshPort,
        sshUsername: sshConfig?.username ?? "",
        sshAuthMethod:
          sshConfig?.privateKey && !sshConfig?.password
            ? "privateKey"
            : "password",
        sshPassword: sshConfig?.password ?? "",
        sshPrivateKey: sshConfig?.privateKey ?? "",
        sshHostKeyFingerprint: sshConfig?.hostKeyFingerprint ?? ""
      });
      setSshPrivateKeyFileName("");
      return;
    }

    if (connectionModalIsOpen && !connectionToEdit) {
      setFormData(defaultForm);
      setSshPrivateKeyFileName("");
    }
  }, [connectionModalIsOpen, connectionToEdit]);

  const handleSelectSshPrivateKey = () => {
    sshPrivateKeyInputRef.current?.click();
  };

  const handleClearSshPrivateKey = () => {
    setFormData((prev) => ({ ...prev, sshPrivateKey: "" }));
    setSshPrivateKeyFileName("");
    if (sshPrivateKeyInputRef.current) {
      sshPrivateKeyInputRef.current.value = "";
    }
  };

  const handleSshPrivateKeyFileChange = async (
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const content = await file.text();
      const filePath = (file as { path?: string }).path;
      setFormData((prev) => ({ ...prev, sshPrivateKey: content }));
      setSshPrivateKeyFileName(filePath ?? file.name);
    } catch (_error) {
      showAlert(t("connectionModal.sshPrivateKeyLoadError"), "error");
    } finally {
      if (sshPrivateKeyInputRef.current) {
        sshPrivateKeyInputRef.current.value = "";
      }
    }
  };

  useEffect(() => {
    if (!storageSecurityModalOpen || !encryptionEnabled) {
      return;
    }
    setStorageSecurityModalOpen(false);
    if (pendingSshEnable) {
      setFormData((prev) => ({
        ...prev,
        sshEnabled: true,
        host: "127.0.0.1"
      }));
      setPendingSshEnable(false);
    }
  }, [storageSecurityModalOpen, encryptionEnabled, pendingSshEnable]);

  const handleChange = (
    event: ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >
  ) => {
    const target = event.target;
    if (
      target instanceof HTMLInputElement &&
      target.type === "checkbox" &&
      target.name === "sshEnabled" &&
      target.checked
    ) {
      if (!encryptionEnabled) {
        openStorageSecurityModal(true);
        return;
      }
      setFormData((prev) => ({
        ...prev,
        sshEnabled: true,
        host: "127.0.0.1"
      }));
      return;
    }
    const value = (() => {
      if (target instanceof HTMLInputElement) {
        if (target.type === "number") {
          return Number(target.value);
        }

        if (target.type === "checkbox") {
          return target.checked;
        }
      }

      return target.value;
    })();

    setFormData((prev) => ({
      ...prev,
      [target.name]: value
    }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (formData.sshEnabled && !encryptionEnabled) {
      openStorageSecurityModal(false);
      return;
    }
    if (isAuthMissing) {
      showAlert(t("connectionModal.authRequired"), "error");
      return;
    }
    if (isSshAuthMissing) {
      showAlert(t("connectionModal.sshAuthRequired"), "error");
      return;
    }
    if (isEditingConnection && connectionToEdit) {
      handleEditConnection(
        { ...buildConnectionPayload(), id: "" },
        connectionToEdit
      );
      closeConnectionModal();
      return;
    }
    // Stays open on failure, so what was typed is not lost.
    if (await handleConnect(buildConnectionPayload())) {
      closeConnectionModal();
      navigate("/panel");
    }
  };

  const handleTestConnection = async (form: HTMLFormElement | null) => {
    if (isTesting || !form?.reportValidity()) return;
    if (formData.sshEnabled && !encryptionEnabled) {
      openStorageSecurityModal(false);
      return;
    }
    if (isAuthMissing) {
      showAlert(t("connectionModal.authRequired"), "error");
      return;
    }
    if (isSshAuthMissing) {
      showAlert(t("connectionModal.sshAuthRequired"), "error");
      return;
    }

    setIsTesting(true);
    const tested = await onTest(buildConnectionPayload());
    if (tested) {
      showAlert(t("connectionModal.testSuccess"), "success");
    }
    setIsTesting(false);
  };

  if (!connectionModalIsOpen) return null;

  const textField = (
    name: keyof typeof defaultForm,
    label: string,
    props: InputHTMLAttributes<HTMLInputElement> = {},
    className = "flex-1"
  ) => (
    <label className={`field ${className}`}>
      {t(`connectionModal.fields.${label}`)}
      <input
        type="text"
        name={name}
        spellCheck={false}
        value={String(formData[name])}
        onChange={handleChange}
        className="input"
        {...props}
      />
    </label>
  );
  const portProps = { type: "number", min: 1, max: 65535, required: true };

  return (
    <>
      <Modal
        title={t(
          isEditingConnection
            ? "connectionModal.editTitle"
            : "connectionModal.title"
        )}
        onClose={closeConnectionModal}
        onSubmit={(event) => void handleSubmit(event)}
        footer={
          <>
            <button
              type="button"
              onClick={(event) =>
                void handleTestConnection(event.currentTarget.form)
              }
              disabled={isTesting}
              className="btn mr-auto"
            >
              {t(
                isTesting ? "connectionModal.testing" : "connectionModal.test"
              )}
            </button>
            <button
              type="button"
              onClick={closeConnectionModal}
              className="btn btn-ghost"
            >
              {t("connectionModal.cancel")}
            </button>
            <button type="submit" className="btn btn-primary">
              {t(
                isEditingConnection
                  ? "connectionModal.save"
                  : "connectionModal.connect"
              )}
            </button>
          </>
        }
      >
        {textField("name", "name", {
          placeholder: t("connectionModal.fields.namePlaceholder"),
          required: true
        })}
        <div className="flex gap-2.5">
          {textField(
            "host",
            "address",
            {
              placeholder: t("connectionModal.fields.hostPlaceholder"),
              required: true
            },
            "flex-[3]"
          )}
          {textField("port", "port", portProps)}
        </div>
        <div className="flex flex-wrap gap-5">
          {(["auth", "ssh"] as const).map((option) => (
            <label key={option} className="flex min-h-8 items-center gap-2">
              <input
                type="checkbox"
                name={`${option}Enabled`}
                checked={formData[`${option}Enabled`]}
                onChange={handleChange}
                className="h-4 w-4 accent-accent"
              />
              {t(`connectionModal.fields.${option}Toggle`)}
            </label>
          ))}
        </div>

        {formData.authEnabled ? (
          <>
            <div className="flex gap-2.5">
              {textField("username", "username", {
                placeholder: t("connectionModal.fields.usernamePlaceholder"),
                required: true
              })}
              {textField("password", "password", {
                type: "password",
                placeholder: t("connectionModal.fields.passwordPlaceholder"),
                required: true
              })}
            </div>
            <p className="text-warn">
              <Trans
                i18nKey="connectionModal.authNote"
                components={{ strong: <strong /> }}
              />
            </p>
          </>
        ) : null}

        {formData.sshEnabled ? (
          <>
            <div className="flex gap-2.5">
              {textField(
                "sshHost",
                "sshHost",
                {
                  placeholder: t("connectionModal.fields.sshHostPlaceholder"),
                  required: true
                },
                "flex-[3]"
              )}
              {textField("sshPort", "sshPort", portProps)}
            </div>
            <div className="flex gap-2.5">
              {textField("sshUsername", "sshUsername", {
                placeholder: t("connectionModal.fields.sshUsernamePlaceholder"),
                required: true
              })}
              <label className="field flex-1">
                {t("connectionModal.fields.sshAuthMethod")}
                <select
                  name="sshAuthMethod"
                  value={formData.sshAuthMethod}
                  onChange={handleChange}
                  className="input"
                >
                  <option value="password">
                    {t("connectionModal.fields.sshAuthMethodPassword")}
                  </option>
                  <option value="privateKey">
                    {t("connectionModal.fields.sshAuthMethodPrivateKey")}
                  </option>
                </select>
              </label>
            </div>
            {formData.sshAuthMethod === "password" ? (
              textField("sshPassword", "sshPassword", {
                type: "password",
                placeholder: t("connectionModal.fields.sshPasswordPlaceholder")
              })
            ) : (
              <div className="flex items-center gap-3">
                <input
                  ref={sshPrivateKeyInputRef}
                  type="file"
                  onChange={(event) =>
                    void handleSshPrivateKeyFileChange(event)
                  }
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={handleSelectSshPrivateKey}
                  className="btn"
                >
                  {t("connectionModal.fields.sshPrivateKeySelect")}
                </button>
                <span className="min-w-0 [overflow-wrap:anywhere] text-muted">
                  {sshPrivateKeyFileName ||
                    t(
                      formData.sshPrivateKey.trim()
                        ? "connectionModal.fields.sshPrivateKeyLoaded"
                        : "connectionModal.fields.sshPrivateKeyHint"
                    )}
                </span>
                {formData.sshPrivateKey.trim() ? (
                  <button
                    type="button"
                    onClick={handleClearSshPrivateKey}
                    className="link ml-auto"
                  >
                    {t("connectionModal.fields.sshPrivateKeyClear")}
                  </button>
                ) : null}
              </div>
            )}
          </>
        ) : null}

        {textField(
          "timeout",
          "timeout",
          { type: "number", min: 1, max: 3600 },
          "w-56"
        )}
      </Modal>
      <StorageSecurityModal
        isOpen={storageSecurityModalOpen}
        onClose={handleCloseStorageSecurityModal}
      />
    </>
  );
};

export default ConnectionModal;
