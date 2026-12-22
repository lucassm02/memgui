import { ArrowPathIcon } from "@heroicons/react/24/outline";
import { useTranslation } from "react-i18next";

import { useModal } from "../hooks/useModal";

const LoadingModal = () => {
  const { loadingModalIsOpen } = useModal();
  const { t } = useTranslation();

  if (!loadingModalIsOpen) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-0 top-11 bottom-0 z-[55] flex cursor-wait items-center justify-center"
    >
      <div className="appear-late flex items-center gap-2.5 rounded-lg border border-edge bg-dialog px-4 py-3 shadow-lg">
        <ArrowPathIcon className="h-4 w-4 animate-spin text-link" />
        {t("loadingModal.loading")}
      </div>
    </div>
  );
};

export default LoadingModal;
