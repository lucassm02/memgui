import { Trans, useTranslation } from "react-i18next";

import { useModal } from "../hooks/useModal";
import Modal from "./Modal";

const FIELDS = [
  "name",
  "address",
  "port",
  "auth",
  "sshToggle",
  "sshPort",
  "sshAuth",
  "sshHostKey",
  "sshStorage",
  "timeout"
];

const SetupGuideModal = () => {
  const { setupGuideModalIsOpen, closeSetupGuideModal } = useModal();
  const { t } = useTranslation();

  if (!setupGuideModalIsOpen) return null;

  return (
    <Modal title={t("setupGuide.title")} onClose={closeSetupGuideModal}>
      <p className="text-warn">
        <Trans
          i18nKey="setupGuide.disclaimer"
          components={{ strong: <strong /> }}
        />
      </p>
      <dl className="flex flex-col gap-2.5">
        {FIELDS.map((field) => (
          <div key={field}>
            <dt className="font-semibold">
              {t(`setupGuide.fields.${field}.title`)}
            </dt>
            <dd className="text-muted">
              <Trans
                i18nKey={`setupGuide.fields.${field}.description`}
                components={{ strong: <strong />, code: <code /> }}
              />
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
};

export default SetupGuideModal;
