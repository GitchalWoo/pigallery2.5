/**
 * Reads and writes the cookies that the frontend itself handles: the CSRF token the server sets
 * (sent back as a header) and the display preferences of the settings page.
 */
export class CookieHelper {

  // Returns null if the cookie is not set or not readable from JS (httpOnly).
  static get(name: string): string | null {
    const prefix = encodeURIComponent(name) + '=';
    const cookie = document.cookie.split('; ').find((c) => c.startsWith(prefix));
    if (cookie === undefined) {
      return null;
    }
    const value = cookie.substring(prefix.length);
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  /**
   * No path, like ngx-cookie-service: the browser uses the folder of the page.
   * Secure on https, so the cookie is never sent over plain http.
   */
  static set(name: string, value: string, expiresInDays: number): void {
    const expires = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toUTCString();
    document.cookie = encodeURIComponent(name) + '=' + encodeURIComponent(value) +
      ';expires=' + expires + ';SameSite=Lax' +
      (window.location.protocol === 'https:' ? ';Secure' : '');
  }
}
