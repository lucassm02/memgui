import { useTranslation } from "react-i18next";

import { useModal } from "../hooks/useModal";
import Modal from "./Modal";

const AlertModal = () => {
  const {
    dismissAlert,
    alertModalIsOpen,
    alertModalMessage,
    alertModalType,
    alertModalMode,
    alertModalConfirmLabel,
    alertModalCancelLabel,
    alertModalOnConfirm,
    alertModalOnCancel,
    alertModalExtraAction,
    alertModalTitle
  } = useModal();
  const { t } = useTranslation();

  if (!alertModalIsOpen) return null;

  const isConfirm = alertModalMode === "confirm";
  const title =
    alertModalTitle?.trim() || t(`alertModal.titles.${alertModalType}`);

  const finish = async (action?: (() => void | Promise<void>) | null) => {
    dismissAlert();
    try {
      await action?.();
    } catch (error) {
      console.error("Confirm modal action failed", error);
    }
  };
  const cancel = () => void finish(alertModalOnCancel);

  return (
    <Modal
      key={`${title}${alertModalMessage}`}
      title={title}
      onClose={cancel}
      width="max-w-md"
      layer="z-[60]"
      footer={
        isConfirm ? (
          <>
            {alertModalExtraAction ? (
              <button
                type="button"
                onClick={() => void finish(alertModalExtraAction.onClick)}
                className="btn mr-auto"
              >
                {alertModalExtraAction.label}
              </button>
            ) : null}
            <button type="button" onClick={cancel} className="btn btn-ghost">
              {alertModalCancelLabel || t("alertModal.cancel")}
            </button>
            <button
              type="button"
              data-autofocus={alertModalType === "error" ? undefined : ""}
              onClick={() => void finish(alertModalOnConfirm)}
              className={`btn ${alertModalType === "error" ? "btn-danger-solid" : "btn-primary"}`}
            >
              {alertModalConfirmLabel || t("alertModal.confirm")}
            </button>
          </>
        ) : (
          <button
            type="button"
            data-autofocus
            onClick={cancel}
            className="btn btn-primary"
          >
            {t("alertModal.close")}
          </button>
        )
      }
    >
      <p className="leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap text-soft">
        {alertModalMessage}
      </p>
    </Modal>
  );
};

export default AlertModal;
