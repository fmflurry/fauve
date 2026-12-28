import { handleRichClick } from '@/modules/bots/presentation/rich-click';

const invoke = vi.fn((_command: string, _args: { url: string }) => Promise.resolve());
const opened = (): string[] =>
  invoke.mock.calls
    .filter(([command]) => command === 'plugin:opener|open_url')
    .map(([, args]) => args.url);

function click(href: string, hooks: Parameters<typeof handleRichClick>[1] = {}): boolean {
  const host = document.createElement('div');
  const link = document.createElement('a');
  link.setAttribute('href', href);
  link.textContent = 'Call';
  host.append(link);
  document.body.append(host);
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'target', { value: link });
  handleRichClick(event, hooks);
  host.remove();
  return event.defaultPrevented;
}

describe('handleRichClick links', () => {
  beforeEach(() => {
    Object.assign(window, { __TAURI_INTERNALS__: { invoke } });
    invoke.mockClear();
  });
  afterEach(() => {
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it('dials a tel: link on the device showing it, separators dropped', () => {
    expect(click('tel:+33 6 12 34 56 78')).toBe(true);
    expect(opened()).toEqual(['tel:+33612345678']);
  });

  it('never plays a tel: link as a video', () => {
    const playLink = vi.fn(() => true);
    click('tel:+33612345678', { playLink });
    expect(playLink).not.toHaveBeenCalled();
    expect(opened()).toEqual(['tel:+33612345678']);
  });

  it('does nothing for a tel: link that is not a phone number', () => {
    expect(click('tel:javascript:alert(1)')).toBe(true);
    expect(click('tel:+33;ext=1')).toBe(true);
    expect(opened()).toEqual([]);
  });

  it('still opens web and mail links', () => {
    click('https://example.com/a');
    click('mailto:a@example.com');
    expect(opened()).toEqual(['https://example.com/a', 'mailto:a@example.com']);
  });

  it('opens only a well-formed mailto: link, rebuilt (ADR 0260)', () => {
    click('mailto:a@example.com?subject=Re%3A%20x&attach=/etc/passwd');
    click('mailto:not-an-address');
    click('mailto:a@example.com?subject=Re%3A%20x');
    expect(opened()).toEqual(['mailto:a@example.com?subject=Re%3A%20x']);
  });

  it('refuses dangerous schemes without navigating the app', () => {
    for (const href of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'vbscript:x',
    ]) {
      expect(click(href)).toBe(true);
    }
    expect(opened()).toEqual([]);
  });
});
