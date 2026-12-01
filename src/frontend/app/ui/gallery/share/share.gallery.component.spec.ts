import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideIcons} from '@ng-icons/core';
import {ionChevronForwardOutline, ionCopyOutline, ionShareSocialOutline, ionTrashOutline} from '@ng-icons/ionicons';
import {provideZonelessTesting, rendered} from '../../../../testing/zoneless';
import {ShareService} from '../share.service';
import {SearchQueryParserService} from '../search/search-query-parser.service';
import {ContentLoaderService} from '../contentLoader.service';
import {NotificationService} from '../../../model/notification.service';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {ClipboardService} from '../../../model/clipboard.service';
import {SearchQueryTypes, TextSearchQueryMatchTypes} from '../../../../../common/entities/SearchQueryDTO';
import {GalleryShareComponent} from './share.gallery.component';

describe('GalleryShareComponent folder sharing', () => {
  const setup = () => {
    const exact = {type: SearchQueryTypes.directory, value: 'family', matchType: TextSearchQueryMatchTypes.exact_match};
    const recursive = {...exact, value: 'family/*', matchType: TextSearchQueryMatchTypes.globMatch};
    const share = {id: 1, sharingKey: 'exact', directoryQuery: exact};
    const content = signal<unknown>({
      directory: {path: '', name: 'family', cache: {mediaCount: 2, recursiveMediaCount: 6}}
    });
    // the component follows the content in an effect: TestBed.tick() runs it
    const setContent = (value: unknown): void => {
      content.set(value);
      TestBed.tick();
    };
    const service = {
      getSharingListForQuery: vi.fn().mockResolvedValue([share]),
      getUrl: vi.fn().mockReturnValue('https://example.test/share/exact'),
      createSharingByDirectory: vi.fn().mockResolvedValue(share),
      updateSharingByDirectory: vi.fn().mockResolvedValue({...share, directoryQuery: recursive}),
      createSharingByQuery: vi.fn().mockResolvedValue(share),
    };
    const clipboard = {copy: vi.fn().mockResolvedValue(true), isSupported: true};
    const notification = {success: vi.fn()};
    const component = TestBed.runInInjectionContext(() => new GalleryShareComponent(
      service as any, {content} as any, notification as any, null!, null!, clipboard as any
    ));
    TestBed.tick();
    return {component, service, clipboard, notification, exact, recursive, setContent};
  };

  it('creates exact folder shares by default, lists both variants, and updates the scope', async () => {
    const {component, service, exact, recursive} = setup();
    expect(component.sharedMediaCount).toBe(2);
    await component.get();
    expect(service.createSharingByDirectory).toHaveBeenCalledWith(exact, null, expect.any(Number), 'family', false);
    expect(service.getSharingListForQuery.mock.calls.slice(0, 2)).toEqual([[exact], [recursive]]);
    expect(component.activeShares()).toHaveLength(1);

    component.input.recursive = true;
    component.input.preventDownload = true;
    expect(component.sharedMediaCount).toBe(6);
    await component.update();
    expect(service.updateSharingByDirectory).toHaveBeenCalledWith(1, recursive, null, expect.any(Number), 'family', true);
    expect(component.isRecursive(component.sharing()!)).toBe(true);
    component.ngOnDestroy();
  });

  it('shares the gallery root and copies the supplied link', async () => {
    const {component, service, clipboard, notification, setContent} = setup();
    setContent({directory: {path: '/', name: '.', cache: {mediaCount: 2, recursiveMediaCount: 6}}});
    await component.get();
    expect(service.createSharingByDirectory).toHaveBeenCalledWith(
      expect.objectContaining({value: '/', matchType: TextSearchQueryMatchTypes.exact_match}), null, expect.any(Number), '/', false);
    await component.copy('https://example.test/share/other');
    expect(clipboard.copy).toHaveBeenCalledWith('https://example.test/share/other');
    expect(notification.success).toHaveBeenCalledOnce();
    component.ngOnDestroy();
  });

  it('keeps search-result shares scoped to their search', async () => {
    const {component, service, setContent} = setup();
    const searchQuery = {type: SearchQueryTypes.any_text, value: 'picnic'};
    setContent({searchResult: {searchQuery}} as any);
    component.input.preventDownload = true;
    await component.get();
    expect(service.createSharingByQuery).toHaveBeenCalledWith(searchQuery, null, expect.any(Number), undefined, undefined, true);
    expect(service.createSharingByDirectory).not.toHaveBeenCalled();
    component.ngOnDestroy();
  });

  it.each(['family*', 'family?'])('keeps sharing exact when the path contains a glob character (%s)', async name => {
    const {component, service, setContent} = setup();
    setContent({directory: {path: 'family', name, cache: {mediaCount: 2, recursiveMediaCount: 6}}});
    component.input.recursive = true;
    expect(component.canShareSubfolders).toBe(false);
    expect(component.sharedMediaCount).toBe(2);
    await component.get();
    expect(service.createSharingByDirectory).toHaveBeenCalledWith({
      type: SearchQueryTypes.directory, value: 'family/' + name, matchType: TextSearchQueryMatchTypes.exact_match
    }, null, expect.any(Number), 'family/' + name, false);
    component.ngOnDestroy();
  });
});

describe('GalleryShareComponent dialog - zoneless', () => {
  afterEach(() => {
    document.querySelectorAll('modal-container, bs-modal-backdrop').forEach((e) => e.remove());
  });

  it('shows the new link and unlocks the fields after the share request, without another event', async () => {
    const share = {id: 1, sharingKey: 'abc'};
    let finish!: (value: unknown) => void;
    const service = {
      getSharingListForQuery: vi.fn().mockResolvedValue([]),
      getUrl: vi.fn().mockReturnValue('https://example.test/share/abc'),
      createSharingByDirectory: vi.fn().mockReturnValue(new Promise(resolve => { finish = resolve; })),
    };
    TestBed.configureTestingModule({
      providers: [
        provideZonelessTesting(),
        provideIcons({ionChevronForwardOutline, ionCopyOutline, ionShareSocialOutline, ionTrashOutline}),
        SearchQueryParserService,
        {provide: ShareService, useValue: service},
        {provide: ContentLoaderService, useValue: {content: signal({directory: {path: '', name: 'family', cache: {mediaCount: 2}}})}},
        {provide: NotificationService, useValue: {success: vi.fn()}},
        {provide: AuthenticationService, useValue: {user: signal(null)}},
        // no clipboard API: share() does not copy, so only the request changes the dialog
        {provide: ClipboardService, useValue: {copy: vi.fn(), isSupported: false}},
      ],
    });
    const fixture = TestBed.createComponent(GalleryShareComponent);
    const view = await rendered(fixture);
    view.querySelector<HTMLButtonElement>('#shareButton')!.click();
    await rendered(fixture);
    const dialog = document.querySelector('modal-container')!;
    const link = () => dialog.querySelector<HTMLInputElement>('#shareLink')!;
    const password = () => dialog.querySelector<HTMLInputElement>('#share-password')!;

    dialog.querySelector<HTMLButtonElement>('#getShareButton')!.click();
    // while the request runs, every field is disabled (so the form is not "valid" and the link says so)
    await vi.waitFor(() => expect(password().disabled).toBe(true));

    // the response arrives with no event in the dialog
    finish(share);
    await vi.waitFor(() => expect(link().value).toBe('https://example.test/share/abc'));
    await vi.waitFor(() => expect(password().disabled).toBe(false));
    expect(dialog.querySelector('#copyButton')).not.toBeNull();
  });
});
