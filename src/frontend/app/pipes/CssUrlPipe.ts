import {Pipe, type PipeTransform} from '@angular/core';

/**
 * Wraps a url into a CSS url() (e.g. for [style.background-image]).
 * Parentheses and quotes are escaped, so they cannot break out of the url().
 * Angular does not sanitize style bindings, so no bypassSecurityTrustStyle is needed.
 */
export const toCssUrl = (url: string): string =>
  'url(' +
  url.replace(/\(/g, '%28')
    .replace(/'/g, '%27')
    .replace(/"/g, '%22')
    .replace(/\)/g, '%29') +
  ')';

@Pipe({
  name: 'cssUrl'
})
export class CssUrlPipe implements PipeTransform {
  /** null (no background) while there is no url */
  transform(url: string | null | undefined): string | null {
    return url ? toCssUrl(url) : null;
  }
}
