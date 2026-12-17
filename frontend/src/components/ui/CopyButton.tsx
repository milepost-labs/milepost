import { useState, useCallback, useEffect, useRef } from 'react';
import { Copy, Check } from 'lucide-react';
import { useAnnouncer } from '../../context/useAnnouncer';

/**
 * Copies a value to the clipboard and briefly shows confirmation.
 *
 * `navigator.clipboard` requires a secure context and may be denied by
 * permissions. When the write is refused the button says so, on screen and
 * to assistive tech, because otherwise the person pastes whatever was on
 * their clipboard before. The full value is always what gets copied, never a
 * truncated display form.
 */

export interface CopyButtonProps {
  /** The full value to copy — never the truncated display. */
  value: string;
  /** Accessible label, e.g. "Copy address" or "Copy transaction hash". */
  label?: string;
  /** Shows the label (then "Copied") as visible text next to the icon, for a
   * button that stands alone rather than sitting inline next to other text. */
  showLabel?: boolean;
}

const COPY_FAILED = 'Couldn’t copy, select the text instead';

export function CopyButton({ value, label = 'Copy', showLabel = false }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const announce = useAnnouncer();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  // No timer outlives the component.
  useEffect(() => clearTimer, []);

  const handleCopy = useCallback(async () => {
    clearTimer();
    try {
      await navigator.clipboard.writeText(value);
      setFailed(false);
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable (insecure context, permission denied, etc.).
      setCopied(false);
      setFailed(true);
      announce(COPY_FAILED, 'alert');
      timer.current = setTimeout(() => setFailed(false), 4000);
    }
  }, [value, announce]);

  return (
    // aria-label mutation on the button alone is not reliably announced —
    // a visually-hidden live region is what actually gets read out.
    <span className="copy-button-wrap">
      <button
        type="button"
        className={`copy-button${copied ? ' copy-button--copied' : ''}${showLabel ? ' copy-button--labelled' : ''}`}
        onClick={handleCopy}
        aria-label={copied ? 'Copied!' : label}
        title={copied ? 'Copied!' : label}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {showLabel && <span aria-hidden="true">{copied ? 'Copied' : label}</span>}
      </button>
      <span role="status" className="visually-hidden">
        {copied ? 'Copied to clipboard' : ''}
      </span>
      {failed && <span className="copy-button__error">{COPY_FAILED}</span>}
    </span>
  );
}
