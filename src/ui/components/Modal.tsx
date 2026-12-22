import { FormEvent, ReactNode, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

type ModalProps = {
  title: string;
  /** Without it the dialog cannot be dismissed. */
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Makes the dialog a form, sent by the submit button of the footer. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  width?: "max-w-md" | "max-w-lg" | "max-w-[640px]";
  layer?: string;
};

/** Open dialogs, the last on top: only that one answers the keyboard. */
const openDialogs: HTMLElement[] = [];

const FOCUSABLE =
  "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex='0'], [contenteditable='true']";

const Modal = ({
  title,
  onClose,
  children,
  footer,
  onSubmit,
  width = "max-w-[640px]",
  layer = "z-50"
}: ModalProps) => {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Before paint: a key pressed right away must not reach the dialog below.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    openDialogs.push(dialog);
    if (!dialog.contains(previousFocus)) {
      const first =
        dialog.querySelector<HTMLElement>("[data-autofocus]") ??
        dialog.querySelector<HTMLElement>(
          "input:not([type=file]), .cm-content"
        );
      (first ?? dialog).focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || openDialogs.at(-1) !== dialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current?.();
      }
      if (event.key === "Tab") {
        const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const edge = event.shiftKey ? items[0] : items.at(-1);
        const active = document.activeElement;
        if (!dialog.contains(active) || active === edge || active === dialog) {
          event.preventDefault();
          (event.shiftKey ? items.at(-1) : items[0])?.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      openDialogs.splice(openDialogs.indexOf(dialog), 1);
      previousFocus?.focus();
    };
  }, []);

  const body = (
    <>
      <div className="flex min-h-0 flex-col gap-3.5 overflow-y-auto p-[18px]">
        {children}
      </div>
      {footer ? (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-[18px] py-3">
          {footer}
        </div>
      ) : null}
    </>
  );

  return createPortal(
    <div
      className={`fixed inset-x-0 top-11 bottom-0 flex items-center justify-center bg-overlay p-6 ${layer}`}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`flex max-h-full w-full flex-col rounded-[10px] border border-edge bg-dialog outline-none ${width}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line px-[18px] py-3.5">
          <h1 id={titleId} className="text-[15px] font-semibold">
            {title}
          </h1>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 text-muted hover:text-fg"
              aria-label={t("common.close")}
            >
              Esc ✕
            </button>
          ) : null}
        </div>
        {onSubmit ? (
          <form onSubmit={onSubmit} className="flex min-h-0 flex-col">
            {body}
          </form>
        ) : (
          body
        )}
      </div>
    </div>,
    document.body
  );
};

export default Modal;
