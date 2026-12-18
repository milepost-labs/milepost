import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NewTabLink, NEW_TAB_NOTICE } from './NewTabLink';

describe('NewTabLink', () => {
  it('opens a new tab, safely', () => {
    render(<NewTabLink href="https://example.org/">Example</NewTabLink>);
    const link = screen.getByRole('link');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('href')).toBe('https://example.org/');
  });

  it('tells a screen reader it opens a new tab, without changing the visible text', () => {
    render(<NewTabLink href="https://example.org/">Example</NewTabLink>);
    // jsdom's name computation drops the space that leads the hidden text;
    // a browser keeps it ("Example (opens in a new tab)").
    const link = screen.getByRole('link', { name: /^Example\s?\(opens in a new tab\)$/ });
    const notice = link.querySelector('.visually-hidden');
    expect(notice?.textContent?.trim()).toBe(NEW_TAB_NOTICE);
    // Everything outside the visually hidden span is what is seen.
    const visible = Array.from(link.childNodes)
      .filter((node) => node !== notice)
      .map((node) => node.textContent)
      .join('');
    expect(visible).toBe('Example');
  });

  it('appends the notice to an aria-label, which replaces the text for a screen reader', () => {
    render(
      <NewTabLink href="https://example.org/" aria-label="View account on Stellar Expert">
        <svg aria-hidden="true" />
      </NewTabLink>,
    );
    const link = screen.getByRole('link', { name: `View account on Stellar Expert ${NEW_TAB_NOTICE}` });
    // Not said twice.
    expect(link.querySelector('.visually-hidden')).toBeNull();
  });

  it('passes other attributes through', () => {
    render(
      <NewTabLink href="https://example.org/" className="ui-button" title="Example site">
        Example
      </NewTabLink>,
    );
    const link = screen.getByRole('link');
    expect(link.className).toBe('ui-button');
    expect(link.getAttribute('title')).toBe('Example site');
  });
});
