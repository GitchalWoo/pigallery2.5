import {TestBed} from '@angular/core/testing';
import {provideZonelessTesting, rendered} from '../../../../../../testing/zoneless';
import {MediaButtonModalComponent} from './media-button-modal.component';
import {MediaButtonModalService} from './media-button-modal.service';
import {NotificationService} from '../../../../../model/notification.service';
import {NetworkService} from '../../../../../model/network/network.service';
import {ContentLoaderService} from '../../../contentLoader.service';
import {type IClientMediaButtonConfigWithBaseApiPath} from '../photo.grid.gallery.component';
import {type GridMedia} from '../../GridMedia';

describe('MediaButtonModalComponent', () => {
  const media = {
    media: {name: 'a.jpg', directory: {path: '', name: 'trip'}, metadata: {title: 'Sunset', size: {width: 1, height: 2}}},
  } as unknown as GridMedia;
  const button = {
    name: 'Tag',
    extensionBasePath: '/ext/',
    apiPath: 'tag',
    popup: {
      header: 'Tag photo',
      fields: ['title'],
      customFields: [
        {id: 'note', label: 'Note', type: 'string', required: true, keepValue: true},
        {id: 'stars', label: 'Stars', type: 'number', defaultValue: 3},
      ],
    },
  } as unknown as IClientMediaButtonConfigWithBaseApiPath;

  let postJson: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    postJson = vi.fn().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      imports: [MediaButtonModalComponent],
      providers: [
        provideZonelessTesting(),
        {provide: NotificationService, useValue: {success: vi.fn(), error: vi.fn()}},
        {provide: NetworkService, useValue: {postJson}},
        {provide: ContentLoaderService, useValue: {}},
      ],
    });
  });

  it('opens with a form built from the media and the field defaults', async () => {
    const fixture = TestBed.createComponent(MediaButtonModalComponent);
    const service = TestBed.inject(MediaButtonModalService);
    let view = await rendered(fixture);
    expect(view.querySelector('.modal')).toBeNull();

    service.showModal(button, media);
    view = await rendered(fixture);
    expect(view.querySelector('.modal-title')!.textContent).toContain('Tag photo');
    expect(fixture.componentInstance.formData()).toEqual({
      fields: {title: 'Sunset'},
      customFields: {note: '', stars: 3},
    });
    // the required note is empty
    expect((view.querySelector('.modal-footer .btn-primary') as HTMLButtonElement).disabled).toBe(true);

    service.hideModal();
    view = await rendered(fixture);
    expect(view.querySelector('.modal')).toBeNull();
  });

  it('starts every dialog with a new form and keeps the values marked keepValue', async () => {
    const fixture = TestBed.createComponent(MediaButtonModalComponent);
    const service = TestBed.inject(MediaButtonModalService);
    service.showModal(button, media);
    await rendered(fixture);
    const first = fixture.componentInstance.formData();
    first.customFields!['note'] = 'keep me';
    first.customFields!['stars'] = 5;

    fixture.componentInstance.executeAction();
    expect(postJson).toHaveBeenCalledWith('/ext/tag', {
      media: 'trip/a.jpg',
      data: {fields: {title: 'Sunset'}, customFields: {note: 'keep me', stars: 5}},
    });
    await vi.waitFor(() => expect(service.modalData()).toBeNull());

    service.showModal(button, media);
    await rendered(fixture);
    const second = fixture.componentInstance.formData();
    expect(second).not.toBe(first);
    expect(second.customFields).toEqual({note: 'keep me', stars: 3});
  });
});
