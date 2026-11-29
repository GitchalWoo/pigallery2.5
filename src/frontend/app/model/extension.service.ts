import {Injectable} from '@angular/core';
import {type UIExtensionDTO} from '../../../common/entities/extension/IClientUIConfig';

/* Injected config / user from server side */
// eslint-disable-next-line @typescript-eslint/no-namespace -- the server injects this global into index.html
declare namespace ServerInject {
  export let UIExtensionConfigs: UIExtensionDTO[];
}

@Injectable({
  providedIn: 'root'
})
export class ExtensionService {
  public readonly UIExtensionConfig: UIExtensionDTO[];

  constructor() {
    this.UIExtensionConfig = ServerInject.UIExtensionConfigs;
  }

}
