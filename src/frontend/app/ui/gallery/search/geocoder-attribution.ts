/* Injected geocoder provider flag from server side */
// eslint-disable-next-line @typescript-eslint/no-namespace -- the server injects this global into index.html
declare namespace ServerInject {
  export let GeocoderDefaultOSM: boolean | undefined;
}

export function isDefaultOsmGeocoder(): boolean {
  return typeof ServerInject !== 'undefined' && ServerInject.GeocoderDefaultOSM === true;
}
