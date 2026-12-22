import CodeMirror from "@uiw/react-codemirror";
import { FormEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import Modal from "./Modal";
import { KeyData } from "@/ui/contexts";
import { useConnections, useModal } from "@/ui/hooks";
import { editorTheme } from "@/ui/utils/editor";
import {
  detectFormat,
  formatExtensions,
  isJson,
  prettyJson,
  VALUE_FORMATS,
  ValueFormat
} from "@/ui/utils/valueFormat";

/** The default limit of Memcached, which also counts the key and the header. */
const LARGE_VALUE_BYTES = 1024 * 1024 - 1024;

const KeyForm = ({
  item,
  onClose
}: {
  item: KeyData | null;
  onClose: () => void;
}) => {
  const { handleCreateKey, handleEditKey } = useConnections();
  const { t } = useTranslation();
  const [key, setKey] = useState(item?.key ?? "");
  const [value, setValue] = useState(item?.value ?? "");
  const [expiration, setExpiration] = useState(
    item?.timeUntilExpiration ? String(item.timeUntilExpiration) : ""
  );
  const [format, setFormat] = useState<ValueFormat>(() =>
    detectFormat(item?.value ?? "")
  );
  const [valueIsMissing, setValueIsMissing] = useState(false);

  const texts = item ? "editKeyModal" : "createKeyModal";
  const extensions = useMemo(
    () => [...editorTheme, ...formatExtensions(format)],
    [format]
  );
  const jsonIsValid = useMemo(
    () => format === "JSON" && isJson(value),
    [format, value]
  );
  const isLarge = useMemo(
    () => new Blob([value]).size > LARGE_VALUE_BYTES,
    [value]
  );

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!value) {
      setValueIsMissing(true);
      return;
    }
    const saved = await (item ? handleEditKey : handleCreateKey)({
      key,
      value,
      size: 0,
      timeUntilExpiration: expiration ? Number(expiration) : undefined
    });
    if (saved) onClose();
  };

  return (
    <Modal
      title={t(`${texts}.title`)}
      onClose={onClose}
      onSubmit={(event) => void handleSubmit(event)}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn btn-ghost">
            {t(`${texts}.cancel`)}
          </button>
          <button type="submit" className="btn btn-primary">
            {t(item ? "editKeyModal.save" : "createKeyModal.create")}
          </button>
        </>
      }
    >
      <label className="field">
        {t("createKeyModal.fields.key")}
        <input
          type="text"
          required
          readOnly={!!item}
          spellCheck={false}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          className="input font-mono"
        />
      </label>
      <div className="flex gap-2.5">
        <label className="field flex-1">
          {t("createKeyModal.fields.expiration")}
          <input
            type="number"
            min={0}
            value={expiration}
            onChange={(event) => setExpiration(event.target.value)}
            placeholder={t("createKeyModal.optional")}
            className="input"
          />
        </label>
        <label className="field flex-1">
          {t("createKeyModal.fields.format")}
          <select
            value={format}
            onChange={(event) => setFormat(event.target.value as ValueFormat)}
            className="input"
          >
            {VALUE_FORMATS.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
      </div>
      {isLarge ? (
        <p className="text-warn">{t("keyModal.sizeWarning")}</p>
      ) : null}
      <div className="field">
        {t("createKeyModal.fields.value")}
        <CodeMirror
          value={value}
          onChange={(next) => {
            setValue(next);
            setValueIsMissing(false);
          }}
          aria-label={t("createKeyModal.fields.value")}
          extensions={extensions}
          theme="none"
          height="224px"
          basicSetup={{ highlightActiveLine: false, foldGutter: false }}
          className={`overflow-hidden rounded-md border bg-canvas ${valueIsMissing ? "border-danger" : "border-edge"}`}
        />
      </div>
      {valueIsMissing ? (
        <p role="alert" className="text-danger">
          {t("createKeyModal.errors.valueRequired")}
        </p>
      ) : null}
      {format === "JSON" && value ? (
        <div className="flex items-center justify-between gap-3">
          <span className={jsonIsValid ? "text-ok" : "text-danger"}>
            {t(jsonIsValid ? "keyModal.validJson" : "keyModal.invalidJson")}
          </span>
          <button
            type="button"
            disabled={!jsonIsValid}
            onClick={() => setValue(prettyJson(value))}
            className="btn !py-[3px]"
          >
            {t("keyModal.format")}
          </button>
        </div>
      ) : null}
    </Modal>
  );
};

const KeyModal = () => {
  const {
    createModalIsOpen,
    closeCreateModal,
    editModalIsOpen,
    closeEditModal,
    itemToEdit
  } = useModal();

  if (editModalIsOpen) {
    return <KeyForm item={itemToEdit} onClose={closeEditModal} />;
  }
  if (createModalIsOpen) {
    return <KeyForm item={null} onClose={closeCreateModal} />;
  }
  return null;
};

export default KeyModal;
