import './browser-compatibility.js';

describe('Browser startup feedback', () => {
  let loading: HTMLHeadingElement;

  beforeEach(() => {
    loading = document.createElement('h2');
    loading.id = 'app-loading-text';
    loading.textContent = 'Loading...';
    document.body.append(loading);
  });

  afterEach(() => loading.remove());

  const reportError = (filename: string, error: Error, absolute = false) => {
    window.dispatchEvent(new ErrorEvent('error', {
      filename: absolute ? filename : new URL(filename, document.baseURI).href,
      message: error.toString(),
      error,
    }));
  };

  it('reports a syntax error in an unlocalized app bundle before startup', () => {
    reportError('main-ABC123.js', new SyntaxError('Unexpected token'));
    expect(loading.textContent).toContain('This browser is too old');
  });

  it.each([
    'en.main-0123456789abcdef0123456789abcdef.js',
    'en.polyfills-0123456789abcdef0123456789abcdef.js',
    'en.chunk-0123456789abcdef0123456789abcdef.js',
    'pt-br.main-abcdef0123456789abcdef0123456789.js?v=1',
    'zh-Hans.chunk-abcdef0123456789abcdef0123456789.js#section',
  ])('reports a syntax error in localized bundle %s', (bundle) => {
    reportError(bundle, new SyntaxError('Unexpected token'));
    expect(loading.textContent).toContain('This browser is too old');
  });

  it('leaves other startup errors, other origins and unrelated scripts alone', () => {
    reportError('en.main-0123456789abcdef0123456789abcdef.js', new Error('Connection lost'));
    reportError('custom-extension.js', new SyntaxError('Unexpected token'));
    reportError('en.custom-extension.js', new SyntaxError('Unexpected token'));
    reportError('https://other.example/en.main-0123456789abcdef0123456789abcdef.js', new SyntaxError('Unexpected token'), true);
    expect(loading.textContent).toBe('Loading...');
  });
});
