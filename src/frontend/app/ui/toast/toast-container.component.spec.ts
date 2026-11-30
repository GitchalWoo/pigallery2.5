import {signal} from '@angular/core';
import {type ComponentFixture, TestBed} from '@angular/core/testing';
import {provideIcons} from '@ng-icons/core';
import {
  ionAlertCircle,
  ionCheckmarkCircle,
  ionChevronDownOutline,
  ionChevronUpOutline,
  ionInformationCircleOutline,
  ionWarningOutline
} from '@ng-icons/ionicons';
import {of} from 'rxjs';
import {ToastContainerComponent} from './toast-container.component';
import {ToastService} from './toast.service';
import {AuthenticationService} from '../../model/network/authentication.service';

describe('ToastContainerComponent', () => {
  let fixture: ComponentFixture<ToastContainerComponent>;
  let service: ToastService;

  const cards = (): HTMLElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('app-toast-card'));
  const render = (): void => fixture.detectChanges();

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideIcons({
          ionAlertCircle, ionCheckmarkCircle, ionChevronDownOutline, ionChevronUpOutline,
          ionInformationCircleOutline, ionWarningOutline
        }),
        {provide: AuthenticationService, useValue: {user: signal(null), userChanges: of(null), hasSession: (): boolean => false}}
      ]
    });
    fixture = TestBed.createComponent(ToastContainerComponent);
    service = TestBed.inject(ToastService);
    render();
  });

  afterEach(() => {
    service.clear();
  });

  it('should show the newest toast on top with its title, text and color', () => {
    service.open({type: 'success', text: 'Saved', timeout: ToastService.TIMEOUT});
    service.open({type: 'error', text: 'Árvíztűrő hiba', title: '(1) Mentés sikertelen', timeout: ToastService.TIMEOUT});
    render();
    expect(cards().length).toBe(2);
    expect(cards()[0].getAttribute('role')).toBe('alert');
    expect(cards()[0].getAttribute('data-toast-type')).toBe('error');
    expect(cards()[0].querySelector('.toast-icon')!.classList).toContain('text-danger');
    expect(cards()[0].querySelector('.toast-bar')!.classList).toContain('countdown');
    expect((cards()[0].querySelector('.toast-bar') as HTMLElement).style.animationDuration).toBe('5000ms');
    expect(cards()[0].querySelector('.toast-title')!.textContent).toContain('(1) Mentés sikertelen');
    expect(cards()[0].querySelector('.toast-text')!.textContent).toContain('Árvíztűrő hiba');
    expect(cards()[1].getAttribute('role')).toBe('status');
    expect(cards()[1].querySelector('.toast-icon')!.classList).toContain('text-success');
  });

  // toasts show file names, server messages and notification details: they must stay text
  it('should show markup in a toast as text', () => {
    const markup = '<img src=x onerror="window.toastXss=true"><b>bold</b>';
    service.open({type: 'error', title: markup, text: markup});
    render();
    const card = cards()[0];
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('b')).toBeNull();
    expect(card.querySelector('.toast-title')!.textContent).toBe(markup);
    expect(card.querySelector('.toast-text')!.textContent).toBe(markup);
    expect((window as {toastXss?: boolean}).toastXss).toBeUndefined();
  });

  it('should close a toast on click and with its close button', () => {
    service.open({type: 'error', text: 'Failed'});
    service.open({type: 'warning', text: 'Careful'});
    render();
    (cards()[1].querySelector('.btn-close') as HTMLElement).click();
    render();
    expect(cards().map((c) => c.textContent)).toEqual([expect.stringContaining('Careful')]);
    cards()[0].click();
    render();
    expect(cards().length).toBe(0);
  });

  // the server notifications: the user may scroll or select a long text
  it('should close a toast without closeOnClick only with its close button', () => {
    service.open({type: 'info', title: 'Index ready', text: 'Details', closeOnClick: false});
    render();
    expect(cards()[0].classList).not.toContain('closable');
    cards()[0].click();
    render();
    expect(cards().length).toBe(1);
    (cards()[0].querySelector('.btn-close') as HTMLElement).click();
    render();
    expect(cards().length).toBe(0);
  });

  it('should show no close button on a toast that is not closable', () => {
    service.open({type: 'info', text: 'Working', closable: false});
    render();
    expect(cards()[0].querySelector('.btn-close')).toBeNull();
    cards()[0].click();
    render();
    expect(cards().length).toBe(1);
  });

  it('should pause the countdown while the mouse is over a toast', () => {
    service.open({type: 'info', text: 'Saved', timeout: ToastService.TIMEOUT});
    render();
    const pause = vi.spyOn(service, 'pause');
    const resume = vi.spyOn(service, 'resume');
    const id = service.toasts()[0].id;
    cards()[0].dispatchEvent(new MouseEvent('mouseenter'));
    cards()[0].dispatchEvent(new MouseEvent('mouseleave'));
    expect(pause).toHaveBeenCalledWith(id);
    expect(resume).toHaveBeenCalledWith(id);
  });

  describe('group', () => {
    beforeEach(() => {
      service.registerGroup('notifications', {
        collapseAfter: 3,
        visibleWhenCollapsed: 3,
        summary: (toasts, hidden, expanded) => ({
          type: 'info',
          color: 'secondary',
          title: expanded ? 'Show fewer' : 'More: ' + hidden.length,
          closable: true
        })
      });
    });

    const notify = (n: number): void => {
      for (let i = 0; i < n; i++) {
        service.open({type: 'error', text: 'Error ' + i, timeout: ToastService.TIMEOUT, group: 'notifications'});
      }
      render();
    };

    it('should not collapse up to the limit', () => {
      notify(3);
      expect(cards().length).toBe(3);
      expect(fixture.nativeElement.querySelector('.summary')).toBeNull();
    });

    it('should show the newest toasts and a summary for the rest, and expand on click', () => {
      notify(5);
      expect(cards().map((c) => c.textContent.trim())).toEqual([
        expect.stringContaining('Error 4'),
        expect.stringContaining('Error 3'),
        expect.stringContaining('Error 2'),
        expect.stringContaining('More: 2')
      ]);
      expect(cards()[3].querySelector('.toast-icon')!.classList).toContain('text-secondary');
      cards()[3].click();
      render();
      expect(cards().length).toBe(6);
      expect(cards()[5].textContent).toContain('Show fewer');
    });

    it('should close the whole group from the summary', () => {
      notify(5);
      (fixture.nativeElement.querySelector('.summary .btn-close') as HTMLElement).click();
      render();
      expect(cards().length).toBe(0);
    });
  });
});
