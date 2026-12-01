import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {GalleryDirectoryComponent} from './directory.gallery.component';
import {ThumbnailManagerService} from '../../thumbnailManager.service';
import {ThumbnailLoaderService, type ThumbnailLoadingListener} from '../../thumbnailLoader.service';
import {QueryService} from '../../../../model/query.service';
import {type SubDirectoryDTO} from '../../../../../../common/entities/DirectoryDTO';
import {Config} from '../../../../../../common/config/public/Config';
import {provideZonelessTesting, rendered} from '../../../../../testing/zoneless';

// Phase 1 of ZONELESS_MIGRATION_PLAN.md: the folder tile shows its cover when the thumbnail is generated
describe('GalleryDirectoryComponent without Zone.js', () => {
  let listener: ThumbnailLoadingListener | null;

  beforeEach(async () => {
    listener = null;
    const loader = {
      loadImage: (_media: unknown, _priority: unknown, l: ThumbnailLoadingListener) => {
        listener = l;
        return {priority: 0};
      },
      removeTask: () => undefined,
    };
    await TestBed.configureTestingModule({
      imports: [GalleryDirectoryComponent],
      providers: [
        provideZonelessTesting(),
        ThumbnailManagerService,
        {provide: ThumbnailLoaderService, useValue: loader},
        {provide: QueryService, useValue: {getParams: () => ({})}},
        provideRouter([]),
      ],
    }).compileComponents();
  });

  const folder = (missingThumbnails: number): SubDirectoryDTO => ({
    name: 'Tó', path: 'Utazás/',
    cache: {
      cover: {
        name: 'cover.jpg', directory: {name: 'Tó', path: 'Utazás/'},
        metadata: {size: {width: 400, height: 300}}, missingThumbnails,
      },
    },
  } as unknown as SubDirectoryDTO);

  it('shows the cover once its thumbnail is generated', async () => {
    const allSizes = Object.values(Config.Media.Photo.generateThumbnailMap()).reduce((a, b) => a | b, 0);
    const fixture = TestBed.createComponent(GalleryDirectoryComponent);
    fixture.componentRef.setInput('directory', folder(allSizes));
    fixture.componentRef.setInput('size', 200);
    let element = await rendered(fixture);
    expect(element.querySelector('.photo')).toBeNull();
    expect(element.querySelector('app-icon')).not.toBeNull();
    expect(element.querySelector('.directory-name')!.textContent).toBe('Tó');

    listener!.onLoad();
    element = await rendered(fixture);
    expect(element.querySelector('.photo')).not.toBeNull();
    expect(element.querySelector('app-icon')).toBeNull();
  });

  it('shows a generated cover at once', async () => {
    const fixture = TestBed.createComponent(GalleryDirectoryComponent);
    fixture.componentRef.setInput('directory', folder(0));
    fixture.componentRef.setInput('size', 200);
    const element = await rendered(fixture);
    expect(element.querySelector('.photo')).not.toBeNull();
    expect(listener).toBeNull();
  });
});
