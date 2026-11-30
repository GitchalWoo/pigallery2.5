import {inject, TestBed} from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import {NetworkService} from './network.service';
import {Message} from '../../../../common/entities/Message';
import {LoadingBarService} from '../loading-bar.service';
import {VersionService} from '../version.service';
import {Config} from '../../../../common/config/public/Config';
import { provideHttpClient, withInterceptorsFromDi, withXhr } from '@angular/common/http';
import {CookieNames} from '../../../../common/CookieNames';
import {CustomHeaders} from '../../../../common/CustomHeaders';

describe('NetworkService Success tests', () => {
  const testUrl = '/test/url';
  const testData = {data: 'testData'};
  const testResponse = 'testResponse';
  const testResponseMessage = new Message(null, testResponse);
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
    imports: [],
    providers: [VersionService, LoadingBarService, NetworkService, provideHttpClient(withXhr(), withInterceptorsFromDi()), provideHttpClientTesting()]
});
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should call GET', inject(
      [NetworkService],
      (networkService: NetworkService) => {
        networkService
            .getJson(testUrl)
            .then(res => {
              expect(res).toBe(testResponse);
            })
            .catch((err) => {
              console.error(err);
              expect(err).toBeUndefined();
            });

        const mockReq = httpMock.expectOne({method: 'GET'});
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        mockReq.flush(testResponseMessage);
      }
  ));

  it('should call POST', inject(
      [NetworkService],
      (networkService: NetworkService) => {
        networkService
            .postJson(testUrl, testData)
            .then(res => {
              expect(res).toBe(testResponse);
            })
            .catch((err) => {
              console.error(err);
              expect(err).toBeUndefined();
            });

        let mockReq = httpMock.expectOne(Config.Server.apiPath + testUrl);
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        mockReq.flush(testResponseMessage);
        expect(mockReq.request.body).toBe(testData);

        networkService
            .postJson(testUrl)
            .then(res => {
              expect(res).toBe(testResponse);
            })
            .catch((err) => {
              console.error(err);
              expect(err).toBeUndefined();
            });

        mockReq = httpMock.expectOne(Config.Server.apiPath + testUrl);
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        expect(mockReq.request.body).toEqual({});
        mockReq.flush(testResponseMessage);
      }
  ));

  it('should call DELETE', inject(
      [NetworkService],
      (networkService: NetworkService) => {
        networkService.deleteJson(testUrl).then((res: any) => {
          expect(res).toBe(testResponse);
        });

        const mockReq = httpMock.expectOne({method: 'DELETE'});
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        mockReq.flush(testResponseMessage);
      }
  ));

  it('should call PUT', inject(
      [NetworkService],
      (networkService: NetworkService) => {
        networkService.putJson(testUrl, testData).then((res: any) => {
          expect(res).toBe(testResponse);
        });

        let mockReq = httpMock.expectOne({});
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        expect(mockReq.request.body).toEqual(testData);
        mockReq.flush(testResponseMessage);

        networkService.putJson(testUrl).then((res: any) => {
          expect(res).toBe(testResponse);
        });

        mockReq = httpMock.expectOne({});
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        expect(mockReq.request.body).toEqual({});
        mockReq.flush(testResponseMessage);
      }
  ));
});

describe('NetworkService Fail tests', () => {
  const testUrl = '/test/url';
  const testData = {data: 'testData'};
  const testError = 'testError';
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
    imports: [],
    providers: [VersionService, LoadingBarService, NetworkService, provideHttpClient(withXhr(), withInterceptorsFromDi()), provideHttpClientTesting()]
});
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should call GET with error', inject(
      [NetworkService],
      (networkService: NetworkService) => {
        networkService
            .getJson(testUrl)
            .then((res: any) => {
              expect(res).toBe(null);
            })
            .catch((err) => {
              expect(err).toBe(
                  `Http failure response for ${Config.Server.apiPath}/test/url: 0 ` + testError
              );
            });

        const mockReq = httpMock.expectOne({method: 'GET'});
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        mockReq.error(null!, {statusText: testError});
      }
  ));

  it('should call POST with error', inject(
      [NetworkService],
      (networkService: NetworkService) => {
        networkService
            .postJson(testUrl, testData)
            .then((res: any) => {
              expect(res).toBe(null);
            })
            .catch((err) => {
              expect(err).toBe(
                  `Http failure response for ${Config.Server.apiPath}/test/url: 0 ` + testError
              );
            });

        const mockReq = httpMock.expectOne({method: 'POST'});
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        expect(mockReq.request.body).toEqual(testData);
        mockReq.error(null!, {statusText: testError});
      }
  ));

  it('should call PUT with error', inject(
      [NetworkService],
      (networkService: NetworkService) => {
        networkService
            .putJson(testUrl, testData)
            .then((res: any) => {
              expect(res).toBe(null);
            })
            .catch((err) => {
              expect(err).toBe(
                  `Http failure response for ${Config.Server.apiPath}/test/url: 0 ` + testError
              );
            });

        const mockReq = httpMock.expectOne({method: 'PUT'});
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        expect(mockReq.request.body).toEqual(testData);
        mockReq.error(null!, {statusText: testError});
      }
  ));

  it('should call DELETE with error', inject(
      [NetworkService],
      (networkService: NetworkService) => {
        networkService
            .deleteJson(testUrl)
            .then((res: any) => {
              expect(res).toBe(null);
            })
            .catch((err) => {
              expect(err).toBe(
                  `Http failure response for ${Config.Server.apiPath}/test/url: 0 ` + testError
              );
            });

        const mockReq = httpMock.expectOne({method: 'DELETE'});
        expect(mockReq.cancelled).toBeFalsy();
        expect(mockReq.request.responseType).toEqual('json');
        mockReq.error(null!, {statusText: testError});
      }
  ));
});

// the double-submit CSRF check of the server: writes send the token of the (not httpOnly) cookie as a header
describe('NetworkService CSRF header', () => {
  let httpMock: HttpTestingController;
  let networkService: NetworkService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [VersionService, LoadingBarService, NetworkService, provideHttpClient(withXhr(), withInterceptorsFromDi()), provideHttpClientTesting()]
    });
    httpMock = TestBed.inject(HttpTestingController);
    networkService = TestBed.inject(NetworkService);
  });

  afterEach(() => {
    document.cookie = CookieNames.csrfToken + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT';
    httpMock.verify();
  });

  const writes = (): void => {
    networkService.postJson('/a', {}).catch(console.error);
    networkService.putJson('/b', {}).catch(console.error);
    networkService.deleteJson('/c').catch(console.error);
  };

  it('should send the token of the cookie on POST, PUT and DELETE', () => {
    document.cookie = CookieNames.csrfToken + '=token-from-the-server';
    writes();
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const request = httpMock.expectOne((r) => r.method === method);
      expect(request.request.headers.get(CustomHeaders.csrfToken)).toBe('token-from-the-server');
      request.flush(new Message(null, null));
    }
  });

  it('should send no header without the cookie', () => {
    writes();
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const request = httpMock.expectOne((r) => r.method === method);
      expect(request.request.headers.has(CustomHeaders.csrfToken)).toBe(false);
      request.flush(new Message(null, null));
    }
  });
});
