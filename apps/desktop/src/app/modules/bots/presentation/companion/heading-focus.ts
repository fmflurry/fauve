/** Moves the focus of the keyboard to the heading of a page, once that heading is there. */
export class HeadingFocus {
  private headings: MutationObserver | null = null;

  moveTo(page: HTMLElement): void {
    this.stop();
    if (focusHeading(page)) return;
    // A board or a channel is read first, and its heading comes with it.
    this.headings = new MutationObserver((_, headings) => {
      if (focusHeading(page)) headings.disconnect();
    });
    this.headings.observe(page, { childList: true, subtree: true });
  }

  stop(): void {
    this.headings?.disconnect();
  }
}

/** False while there is no heading to focus. A focus that is somewhere else stays there. */
function focusHeading(page: HTMLElement): boolean {
  if (document.activeElement !== document.body) return true;
  const heading = page.querySelector<HTMLElement>('h1, h2');
  if (heading === null) return false;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  // Only for this once: a later click on the heading does not take the focus.
  heading.addEventListener('blur', () => heading.removeAttribute('tabindex'), { once: true });
  return true;
}
