import type {GalleryLightboxMediaComponent} from './media.lightbox.gallery.component';

/**
 * Replaces one of the component's element queries (a viewChild signal) with a stand-in element.
 */
export const mockElement = (component: GalleryLightboxMediaComponent,
                            query: 'imageElement' | 'liveVideo' | 'video', element: unknown): void => {
  (component as unknown as Record<string, unknown>)[query] = () => ({nativeElement: element});
};
