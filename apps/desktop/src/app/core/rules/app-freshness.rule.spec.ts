import { describe, expect, it } from 'vitest';
import { appFreshness } from './app-freshness.rule';

describe('appFreshness', () => {
  const base = { appVersion: '0.21.0', source: 'this-server' as const, reloadedFor: null };

  it('is current when the server is not ahead, or its version is unknown', () => {
    expect(appFreshness({ ...base, serverVersion: '0.21.0' })).toBe('current');
    expect(appFreshness({ ...base, serverVersion: '0.20.2' })).toBe('current');
    expect(appFreshness({ ...base, serverVersion: null })).toBe('current');
  });

  it('reloads an app the checked gateway serves, once per server version', () => {
    expect(appFreshness({ ...base, serverVersion: '0.21.1' })).toBe('reload');
    expect(appFreshness({ ...base, serverVersion: '0.21.1', reloadedFor: '0.21.0' })).toBe(
      'reload',
    );
  });

  it('asks for a host rebuild when the reload for that version still left the app behind', () => {
    expect(appFreshness({ ...base, serverVersion: '0.21.1', reloadedFor: '0.21.1' })).toBe(
      'rebuild-host',
    );
  });

  it('asks to update an app no gateway serves, such as the desktop shell', () => {
    expect(appFreshness({ ...base, source: 'none', serverVersion: '0.22.0' })).toBe('update-app');
  });

  it('does nothing about a newer server that did not serve this app', () => {
    expect(appFreshness({ ...base, source: 'another-server', serverVersion: '0.22.0' })).toBe(
      'current',
    );
  });
});
