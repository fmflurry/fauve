import { tabLabel } from '@/modules/bots/core/rules/browser-tab-label';

describe('tabLabel', () => {
  it("shows the page's own title, on one line", () => {
    expect(tabLabel({ title: ' Happening now. ', url: 'https://x.com/' })).toBe('Happening now.');
    expect(tabLabel({ title: 'Sign in\n  Google', url: '' })).toBe('Sign in Google');
  });

  it('falls back to the host, without www, when the page has no title yet', () => {
    expect(tabLabel({ title: '', url: 'https://www.accounts.google.com/signin' })).toBe(
      'accounts.google.com',
    );
    expect(tabLabel({ title: '  ', url: 'http://127.0.0.1:4200/' })).toBe('127.0.0.1');
  });

  it('calls a blank or unreadable page a new tab', () => {
    expect(tabLabel({ title: '', url: '' })).toBe('New tab');
    expect(tabLabel({ title: '', url: 'about:blank' })).toBe('New tab');
    expect(tabLabel({ title: '', url: 'not a url' })).toBe('New tab');
  });

  it('strips the characters a page could use to spoof another site', () => {
    expect(tabLabel({ title: 'bank.example\u202E evil', url: '' })).toBe('bank.example evil');
    expect(tabLabel({ title: '\u2066\u2069\u200B', url: 'https://www.bank.example/' })).toBe(
      'bank.example',
    );
    expect(tabLabel({ title: 'A\u0000B\u009FC', url: '' })).toBe('ABC');
  });

  it('keeps the joiners an emoji family or an Indic conjunct needs', () => {
    expect(tabLabel({ title: '👨‍👩‍👧 family', url: '' })).toBe('👨‍👩‍👧 family');
    expect(tabLabel({ title: 'क्\u200Cष', url: '' })).toBe('क्\u200Cष');
  });
});
