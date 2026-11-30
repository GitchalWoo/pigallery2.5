import {Injectable} from '@angular/core';

@Injectable({
  providedIn: 'root'
})
export class ClipboardService {
  /**
   * navigator.clipboard only exists in secure contexts (https or localhost).
   * Without it, only a click can copy (see copy()), so the share dialog does not copy its link by itself.
   */
  public get isSupported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.clipboard?.writeText && window.isSecureContext;
  }

  /**
   * Copies the text to the clipboard. Returns false if the browser refused it.
   * Many installs run on plain http, so it falls back to copying from a hidden textarea
   * (adapted from upstream's copyToClipboard, 6c976a37). The fallback needs a click of the user.
   */
  public async copy(text: string): Promise<boolean> {
    if (this.isSupported) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (err) {
        // e.g. the document is not focused: try the fallback
        console.warn('Failed to copy text using navigator.clipboard.writeText:', err);
      }
    }
    return ClipboardService.copyWithTextarea(text);
  }

  private static copyWithTextarea(text: string): boolean {
    const focused = document.activeElement as HTMLElement | null;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      // execCommand is deprecated, but it is the only way to copy without a secure context (plain http)
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      textarea.remove();
      focused?.focus();
    }
  }
}
