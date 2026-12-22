import { Trans, useTranslation } from "react-i18next";

import { useModal } from "../hooks/useModal";
import Modal from "./Modal";
import { DEFAULT_KEY_QUERY } from "@/ui/constants/keyQuery";

const SECTIONS = { filters: 4, ordering: 2, examples: 3 };

const QueryGuideModal = () => {
  const { queryGuideModalIsOpen, closeQueryGuideModal } = useModal();
  const { t } = useTranslation();

  if (!queryGuideModalIsOpen) return null;

  return (
    <Modal title={t("queryGuide.title")} onClose={closeQueryGuideModal}>
      <p className="text-muted">{t("queryGuide.description")}</p>
      {Object.entries(SECTIONS).map(([section, items]) => (
        <section key={section}>
          <h2 className="font-semibold">
            {t(`queryGuide.sections.${section}.title`)}
          </h2>
          <ul className="mt-1.5 flex flex-col gap-1.5 text-soft">
            {Array.from({ length: items }, (_, index) => (
              <li key={index}>
                <Trans
                  i18nKey={`queryGuide.sections.${section}.item${index + 1}`}
                  values={{ defaultQuery: DEFAULT_KEY_QUERY }}
                  components={{
                    code: (
                      <code className="rounded bg-selected px-1 py-0.5 text-xs text-fg" />
                    )
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Modal>
  );
};

export default QueryGuideModal;
