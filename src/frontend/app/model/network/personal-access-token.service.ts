import {Injectable} from '@angular/core';
import {NetworkService} from './network.service';
import type {
  AdminPersonalAccessTokenDTO,
  CreatedPersonalAccessTokenDTO,
  CreatePersonalAccessTokenRequest,
  PersonalAccessTokenDTO,
  RotatePersonalAccessTokenRequest,
} from '../../../../common/entities/PersonalAccessTokenDTO';

@Injectable({providedIn: 'root'})
export class PersonalAccessTokenService {
  constructor(private networkService: NetworkService) {}

  public listOwn(): Promise<PersonalAccessTokenDTO[]> {
    return this.networkService.getJson<PersonalAccessTokenDTO[]>('/tokens');
  }

  public createOwn(request: CreatePersonalAccessTokenRequest): Promise<CreatedPersonalAccessTokenDTO> {
    return this.networkService.postJson<CreatedPersonalAccessTokenDTO>('/tokens', request);
  }

  public rotateOwn(
    id: number,
    request: RotatePersonalAccessTokenRequest = {}
  ): Promise<CreatedPersonalAccessTokenDTO> {
    return this.networkService.postJson<CreatedPersonalAccessTokenDTO>(`/tokens/${id}/rotate`, request);
  }

  public revokeOwn(id: number): Promise<void> {
    return this.networkService.deleteJson<void>(`/tokens/${id}`);
  }

  public listAllForAdmin(): Promise<AdminPersonalAccessTokenDTO[]> {
    return this.networkService.getJson<AdminPersonalAccessTokenDTO[]>('/admin/tokens');
  }

  public revokeAsAdmin(id: number): Promise<void> {
    return this.networkService.deleteJson<void>(`/admin/tokens/${id}`);
  }
}
