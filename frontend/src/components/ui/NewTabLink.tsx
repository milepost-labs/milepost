import type { AnchorHTMLAttributes, ReactNode } from 'react';

/** What a screen reader hears after the link's name. */
export const NEW_TAB_NOTICE = '(opens in a new tab)';

export interface NewTabLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'target' | 'rel'> {
  href: string;
  children: ReactNode;
}

/**
 * A link that opens in a new tab and says so.
 *
 * A tab that opens without warning disorients someone using a screen reader:
 * Back no longer returns them where they were. So every such link carries
 * "(opens in a new tab)" for assistive technology only; the visible text is
 * whatever the caller passes. When the caller names the link with
 * `aria-label`, which replaces the text content for a screen reader, the
 * notice is appended to that label instead.
 *
 * The only place in src/ allowed to write `target="_blank"`: eslint.config.js
 * fails a raw one anywhere else, so the next new-tab link cannot forget.
 */
export function NewTabLink({ children, 'aria-label': ariaLabel, ...props }: NewTabLinkProps) {
  return (
    <a
      {...props}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={ariaLabel ? `${ariaLabel} ${NEW_TAB_NOTICE}` : undefined}
    >
      {children}
      {!ariaLabel && <span className="visually-hidden"> {NEW_TAB_NOTICE}</span>}
    </a>
  );
}
