import { useEffect, useId, useRef, type KeyboardEvent } from 'react';

type Props = {
  readonly preview: string | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
};

export function StopConfirm({ preview, onConfirm, onCancel }: Props) {
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const stop = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement;
    cancel.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  const keyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    const first = cancel.current;
    const last = stop.current;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <>
      <div className="confirm-backdrop" onClick={onCancel} />
      <div
        className="confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-body`}
        onKeyDown={keyDown}
      >
        <h2 id={`${id}-title`}>Stop the current job?</h2>
        <p id={`${id}-body`}>
          {preview === null ? 'The golem drops this work now.' : `“${preview}”.`} It gets no reply
          until you send it again.
        </p>
        <div className="confirm-actions">
          <button ref={cancel} type="button" onClick={onCancel}>
            Cancel
          </button>
          <button ref={stop} type="button" className="danger" onClick={onConfirm}>
            Stop
          </button>
        </div>
      </div>
    </>
  );
}
