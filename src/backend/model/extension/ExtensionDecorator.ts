import {IExtensionEvent, IExtensionEvents} from './IExtension';
import {ExtensionEvent} from './ExtensionEvent';

export class ExtensionDecoratorObject {
  public static events: IExtensionEvents;

  static init(events: IExtensionEvents) {
    this.events = events;
  }

}

export const ExtensionDecorator = <I extends unknown[], O>(fn: (ee: IExtensionEvents) => IExtensionEvent<I, O>) => {
  return (
    target: unknown,
    propertyName: string,
    descriptor: TypedPropertyDescriptor<(...args: I) => Promise<O>>
  ) => {

    const targetMethod = descriptor.value;
    if (!targetMethod) {
      return descriptor;
    }
    descriptor.value = async function(...args: I) {
      if (!ExtensionDecoratorObject.events) {
        return await targetMethod.apply(this, args);
      }

      const event = fn(ExtensionDecoratorObject.events) as ExtensionEvent<I, O>;
      const eventObj = {stopPropagation: false};
      const input = await event.triggerBefore(args, eventObj);

      // skip the rest of the execution if the before handler asked for stop propagation
      if (eventObj.stopPropagation) {
        return input as O;
      }
      // Before handlers return arguments unless they stop propagation.
      const argsAfterHandlers = input as I;
      const out = await targetMethod.apply(this, argsAfterHandlers);
      return await event.triggerAfter(argsAfterHandlers, out);
    };

    return descriptor;
  };
};
