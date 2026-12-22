import { useTranslation } from "react-i18next";

import { useDarkMode, useModal } from "@/ui/hooks";

const ConnectionHome = () => {
  const { darkMode } = useDarkMode();
  const { openConnectionModal, openSetupGuideModal } = useModal();
  const { t } = useTranslation();

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-7 text-center">
      <img
        src={darkMode ? "images/logo-white.svg" : "images/logo.svg"}
        alt=""
        className="h-20 w-20"
      />
      <h1 className="text-base font-semibold">
        {t("connectionHome.welcomeTitle")}
      </h1>
      <p className="max-w-[440px] leading-5 text-muted">
        {t("connectionHome.welcomeDescription")}
      </p>
      <button
        type="button"
        onClick={() => openConnectionModal()}
        className="btn btn-primary"
      >
        + {t("connectionModal.title")}
      </button>
      <button type="button" onClick={openSetupGuideModal} className="link">
        {t("setupGuide.title")}
      </button>
    </div>
  );
};

export default ConnectionHome;
