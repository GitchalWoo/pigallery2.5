import {CssUrlPipe, toCssUrl} from './CssUrlPipe';

describe('CssUrlPipe', () => {
  it('wraps a url into url()', () => {
    expect(new CssUrlPipe().transform('/api/gallery/content/a.jpg/thumbnail/240'))
      .toBe('url(/api/gallery/content/a.jpg/thumbnail/240)');
  });

  it('gives null without a url, so the binding removes the background', () => {
    expect(new CssUrlPipe().transform(null)).toBeNull();
    expect(new CssUrlPipe().transform('')).toBeNull();
  });

  it('escapes parentheses and quotes, so a file name cannot break out of url()', () => {
    const css = toCssUrl(`/a) ;background:red;(/b'"c.jpg`);
    expect(css).toBe('url(/a%29 ;background:red;%28/b%27%22c.jpg)');
    expect(css.slice(4, -1)).not.toMatch(/[()'"]/);
  });

  it('gives a value the browser keeps as one background image', () => {
    const element = document.createElement('div');
    element.style.backgroundImage = toCssUrl('/x).jpg');
    expect(element.style.backgroundImage).toContain('%29');
    expect(element.style.backgroundColor).toBe('');
  });
});
