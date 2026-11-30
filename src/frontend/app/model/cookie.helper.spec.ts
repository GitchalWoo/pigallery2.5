import {CookieHelper} from './cookie.helper';

describe('CookieHelper', () => {
  const name = 'pigallery2-test-cookie';

  afterEach(() => {
    document.cookie = name + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT';
    vi.restoreAllMocks();
  });

  it('should return null for a missing cookie', () => {
    expect(CookieHelper.get(name)).toBeNull();
  });

  it('should read back what it set, including non-ASCII text', () => {
    CookieHelper.set(name, 'Árvíztűrő; tükörfúrógép', 1);
    expect(CookieHelper.get(name)).toBe('Árvíztűrő; tükörfúrógép');
  });

  it('should not match a cookie that only starts with the name', () => {
    CookieHelper.set(name + '-other', 'x', 1);
    expect(CookieHelper.get(name)).toBeNull();
    document.cookie = name + '-other=;expires=Thu, 01 Jan 1970 00:00:00 GMT';
  });

  it('should read a cookie that the server set, e.g. the CSRF token', () => {
    document.cookie = name + '=abc123';
    expect(CookieHelper.get(name)).toBe('abc123');
  });

  const written = (): string => {
    let cookie = '';
    vi.spyOn(document, 'cookie', 'set').mockImplementation((value: string) => {
      cookie = value;
    });
    CookieHelper.set(name, '1', 1);
    return cookie;
  };

  it('should write SameSite=Lax and no path, and Secure only on https', () => {
    const cookie = written();
    expect(cookie).toContain(';SameSite=Lax');
    expect(cookie).not.toContain('path=');
    // JSDOM serves the page over http
    expect(cookie).not.toContain('Secure');

    vi.spyOn(window, 'location', 'get').mockReturnValue({protocol: 'https:'} as Location);
    expect(written()).toMatch(/;SameSite=Lax;Secure$/);
  });
});
