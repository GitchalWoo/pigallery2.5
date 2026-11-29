import {TestBed} from '@angular/core/testing';
import {GridSizeMenuComponent} from './grid-size-menu.component';
import {GridSizes} from '../../../../../common/entities/GridSizes';

describe('GridSizeMenuComponent', () => {
  const setup = async (size: GridSizes, isDefault: boolean) => {
    await TestBed.configureTestingModule({imports: [GridSizeMenuComponent]}).compileComponents();
    const fixture = TestBed.createComponent(GridSizeMenuComponent);
    fixture.componentRef.setInput('size', size);
    fixture.componentRef.setInput('isDefault', isDefault);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const toggle = element.querySelector<HTMLButtonElement>('#button-grid-size')!;
    const open = async (): Promise<HTMLButtonElement[]> => {
      toggle.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      return [...element.querySelectorAll<HTMLButtonElement>('#grid-size-dropdown button[role="menuitem"]')];
    };
    return {fixture, toggle, open};
  };

  it('outlines the button of the default size and fills a chosen one', async () => {
    const outlined = await setup(GridSizes.medium, true);
    expect(outlined.toggle.classList).toContain('btn-outline-secondary');
    expect(outlined.toggle.classList).not.toContain('btn-secondary');

    outlined.fixture.componentRef.setInput('isDefault', false);
    outlined.fixture.detectChanges();
    expect(outlined.toggle.classList).toContain('btn-secondary');
    expect(outlined.toggle.classList).not.toContain('btn-outline-secondary');
  });

  it('lists every size as a button, marks the current one and reports a choice', async () => {
    const {fixture, open} = await setup(GridSizes.large, false);
    const chosen: GridSizes[] = [];
    fixture.componentInstance.sizeChange.subscribe(s => chosen.push(s));

    const items = await open();
    const sizes = Object.values(GridSizes).filter((v): v is GridSizes => typeof v === 'number');
    expect(items).toHaveLength(sizes.length);
    for (const item of items) {
      expect(item.type).toBe('button');
    }
    expect(items.filter(i => i.classList.contains('active'))).toHaveLength(1);
    expect(items[sizes.indexOf(GridSizes.large)].classList).toContain('active');

    items[sizes.indexOf(GridSizes.small)].click();
    expect(chosen).toEqual([GridSizes.small]);
  });
});
