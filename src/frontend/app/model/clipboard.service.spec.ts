import {ClipboardService} from './clipboard.service';

describe('ClipboardService', () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalExecCommand = document.execCommand;

  const setUp = (secure: boolean, writeText?: (text: string) => Promise<void>) => {
    // JSDOM has no isSecureContext
    Object.defineProperty(window, 'isSecureContext', {configurable: true, value: secure});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: writeText ? {writeText: vi.fn(writeText)} : undefined
    });
    // JSDOM has no execCommand; the fallback copies what the textarea has selected
    let copied: string | null = null;
    const execCommand = vi.fn((command: string): boolean => {
      const textarea = document.querySelector('textarea')!;
      copied = textarea.value.substring(textarea.selectionStart, textarea.selectionEnd);
      return command === 'copy';
    });
    document.execCommand = execCommand;
    return {execCommand, copied: (): string | null => copied};
  };

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as {isSecureContext?: boolean}).isSecureContext;
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      delete (navigator as {clipboard?: Clipboard}).clipboard;
    }
    document.execCommand = originalExecCommand;
  });

  it('copies with navigator.clipboard in a secure context', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const {execCommand} = setUp(true, writeText);
    const service = new ClipboardService();
    expect(service.isSupported).toBe(true);
    expect(await service.copy('https://gallery.example/share/abc')).toBe(true);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://gallery.example/share/abc');
    expect(execCommand).not.toHaveBeenCalled();
  });

  it('copies from a hidden textarea on plain http, and removes it again', async () => {
    const {execCommand, copied} = setUp(false);
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();
    const service = new ClipboardService();
    expect(service.isSupported).toBe(false);

    expect(await service.copy('http://192.168.1.2/share/abc')).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(copied()).toBe('http://192.168.1.2/share/abc');
    expect(document.querySelector('textarea')).toBeNull();
    // the focus goes back to the button that was clicked
    expect(document.activeElement).toBe(button);
    button.remove();
  });

  it('falls back to the textarea when navigator.clipboard refuses', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const {execCommand} = setUp(true, () => Promise.reject(new Error('Document is not focused.')));
    expect(await new ClipboardService().copy('x')).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('reports a refused copy', async () => {
    const {execCommand} = setUp(false);
    execCommand.mockReturnValue(false);
    expect(await new ClipboardService().copy('x')).toBe(false);
    execCommand.mockImplementation(() => {
      throw new Error('not allowed');
    });
    expect(await new ClipboardService().copy('x')).toBe(false);
    expect(document.querySelector('textarea')).toBeNull();
  });
});
