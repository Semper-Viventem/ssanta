import { describe, expect, it } from 'vitest';
import { buildAuthRedirectUrl, sanitizeReturnToPath } from '../src/state/return-to';

describe('sanitizeReturnToPath & buildAuthRedirectUrl', () => {
  it('preserves valid relative paths and rejects unsafe or auth-loop targets', () => {
    expect(sanitizeReturnToPath('/profile')).toBe('/profile');
    expect(sanitizeReturnToPath('/invite/abc?lang=ru#top')).toBe('/invite/abc?lang=ru#top');
    expect(sanitizeReturnToPath('/author')).toBe('/author');
    const unsafe = [
      null,
      '',
      '   ',
      'https://evil.com',
      '//evil.com',
      '/..//evil.com',
      '/.//evil.com',
      '/\\evil.com',
      '/\t/bad',
    ];
    const loops = [
      '/bad\u007fpath',
      '/auth',
      '/AUTH',
      '/auth?x=1',
      '/auth/reset',
      '/Auth/reset',
      '/verify-email',
      '/Verify-Email',
      '/verify-email/done',
    ];
    for (const candidate of [...unsafe, ...loops])
      expect(sanitizeReturnToPath(candidate)).toBe('/');
  });

  it('builds auth redirect URLs encoding safe returnTo and omitting root/loop paths', () => {
    expect(buildAuthRedirectUrl('/profile', '')).toBe('/auth?returnTo=%2Fprofile');
    expect(buildAuthRedirectUrl('/invite/abc', '?lang=ru')).toBe(
      '/auth?returnTo=%2Finvite%2Fabc%3Flang%3Dru',
    );
    expect(buildAuthRedirectUrl('/', '')).toBe('/auth');
    expect(buildAuthRedirectUrl('/auth', '?x=1')).toBe('/auth');
  });
});
