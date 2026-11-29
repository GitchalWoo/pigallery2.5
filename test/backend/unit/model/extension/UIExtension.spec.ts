import {expect} from 'chai';
import {UIExtension} from '../../../../../src/backend/model/extension/UIExtension';
import {ExtensionObject} from '../../../../../src/backend/model/extension/ExtensionObject';
import {IClientMediaButtonConfig} from '../../../../../src/common/entities/extension/IClientUIConfig';

describe('UIExtension', () => {

  const create = () => {
    const routes: string[][] = [];
    const extensionObject = {
      RESTApi: {post: {mediaJsonResponse: (paths: string[]): string => { routes.push(paths); return paths[0]; }}}
    } as unknown as ExtensionObject<unknown>;
    return {ui: new UIExtension(extensionObject), routes};
  };
  const button = (apiPath?: string) => ({name: 'button', svgIcon: {viewBox: '', items: ''}, apiPath} as IClientMediaButtonConfig);

  it('registers the route of a button with an api path', () => {
    const {ui, routes} = create();
    ui.addMediaButton(button('do'), async () => undefined);
    expect(ui.buttonConfigs).to.have.length(1);
    expect(routes).to.deep.equal([['do']]);
  });

  it('does not register a route for a button without an api path', () => {
    const {ui, routes} = create();
    ui.addMediaButton(button(), async () => undefined);
    ui.addMediaButton(button(), undefined!);
    expect(ui.buttonConfigs).to.have.length(2);
    expect(routes).to.deep.equal([]);
  });
});
