import {ChangeDetectorRef, Component, type OnInit, signal, viewChild, ChangeDetectionStrategy} from '@angular/core';
import {ModalDirective} from 'ngx-bootstrap/modal';
import {type UserDTO, UserRoles} from '../../../../../common/entities/UserDTO';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {NavigationService} from '../../../model/navigation.service';
import {Router} from '@angular/router';
import {Config} from '../../../../../common/config/public/Config';
import {NotificationService} from '../../../model/notification.service';
import {Utils} from '../../../../../common/Utils';
import {ErrorCodes, ErrorDTO, isErrorDTO, errorMessage} from '../../../../../common/entities/Error';
import {UsersSettingsService} from './users.service';
import {FormsModule} from '@angular/forms';
import {NgIconComponent} from '@ng-icons/core';
import {StringifyRole} from '../../../pipes/StringifyRolePipe';
import {type UserSettingsDTO} from '../../../../../common/entities/UserSettingsDTO';
import {type SearchQueryDTO, SearchQueryTypes, type TextSearch} from '../../../../../common/entities/SearchQueryDTO';
import {GallerySearchFieldComponent} from '../../gallery/search/search-field/search-field.gallery.component';
import {DirectorySearchListSettingsComponent} from '../directory-search-list/directory-search-list.settings.component';

@Component({
  selector: 'app-settings-users',
  templateUrl: './users.component.html',
  styleUrls: ['./users.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [FormsModule, NgIconComponent, ModalDirective, StringifyRole, GallerySearchFieldComponent,
    DirectorySearchListSettingsComponent]
})
export class UsersComponent implements OnInit {

  readonly childModal = viewChild.required<ModalDirective>('userModal');
  readonly editModal = viewChild.required<ModalDirective>('editUserModal');
  public newUser = {} as UserDTO;
  public userRoles: { key: number; value: string }[] = [];
  public readonly users = signal<UserDTO[]>([]);
  public error: string | null = null;
  public inProgress = false;

  public editUser: UserDTO | null = null;
  public editSettings: UserSettingsDTO = {};
  public newPassword = '';
  public editOriginalUser: UserDTO | null = null;

  // Confirm password fields for validation
  public newUserPasswordConfirm = '';
  public confirmNewPassword = '';

  get newUserPasswordsMismatch(): boolean {
    return !!this.newUser?.password && this.newUserPasswordConfirm !== this.newUser.password;
  }

  get editPasswordsMismatch(): boolean {
    // Only consider mismatch if at least one of them is non-empty
    if (!this.newPassword && !this.confirmNewPassword) {
      return false;
    }
    return this.newPassword !== this.confirmNewPassword;
  }

  constructor(
    private authService: AuthenticationService,
    private userSettings: UsersSettingsService,
    private notification: NotificationService,
    private navigation: NavigationService,
    private router: Router,
    private changeDetector: ChangeDetectorRef
  ) {
  }

  ngOnInit(): void {
    if (!this.Enabled) {
      return;
    }
    this.userRoles = Utils.enumToArray(UserRoles)
      .filter((r) => r.key !== UserRoles.LimitedGuest)
      .filter((r) => r.key <= (this.authService.user()?.role ?? 0))
      .sort((a, b) => a.key - b.key);

    this.getUsersList();
  }

  canModifyUser(user: UserDTO): boolean {
    const currentUser = this.authService.user();
    if (!currentUser) {
      return false;
    }

    return currentUser.role >= user.role;
  }

  canDeleteUser(user: UserDTO): boolean {
    const currentUser = this.authService.user();
    if (!currentUser) {
      return false;
    }

    return currentUser.name !== user.name && currentUser.role >= user.role;
  }

  canModifyRole(user: UserDTO | null): boolean {
    const currentUser = this.authService.user();
    if (!currentUser || !user) {
      return false;
    }

    return currentUser.name !== user.name && currentUser.role >= user.role;
  }

  canUnlinkOidc(user: UserDTO): boolean {
    return !!(user.oidcIssuer || user.oidcSubject) && this.canDeleteUser(user);
  }

  async unlinkOidc(user: UserDTO): Promise<void> {
    if (!this.canUnlinkOidc(user)) {
      return;
    }
    try {
      await this.userSettings.unlinkOidc(user);
      await this.getUsersList();
    } catch {
      this.notification.error($localize`Could not unlink OIDC identity`);
    }
  }

  get Enabled(): boolean {
    return this.authService.hasAccount() && this.authService.isAuthorized(UserRoles.Admin);
  }

  /** A visitor with the optional-login role can open the settings, but managing accounts needs a signed-in Admin. */
  get NeedsSignIn(): boolean {
    return !Config.Users.authenticationRequired && !this.authService.hasAccount();
  }

  login(): void {
    this.navigation.toLogin(this.router.url).catch(console.error);
  }


  initNewUser(): void {
    this.newUser = {role: UserRoles.User} as UserDTO;
    this.newUserPasswordConfirm = '';
    this.childModal().show();
  }

  async addNewUser(): Promise<void> {
    try {
      // prevent if passwords mismatch
      if (this.newUserPasswordsMismatch) {
        this.notification.error($localize`Passwords do not match`, $localize`User creation error!`);
        return;
      }
      await this.userSettings.createUser(this.newUser);
      await this.getUsersList();
      this.childModal().hide();
    } catch (e) {
      const err = isErrorDTO(e) ? e : undefined;
      this.notification.error(
        err ? err.message + ', ' + err.details : errorMessage(e),
        $localize`User creation error!`
      );
    }
  }

  async updateRole(user: UserDTO): Promise<void> {
    await this.userSettings.updateRole(user);
    await this.getUsersList();
    this.childModal().hide();
  }

  async deleteUser(user: UserDTO): Promise<void> {
    await this.userSettings.deleteUser(user);
    await this.getUsersList();
    this.childModal().hide();
  }

  async openEditUser(user: UserDTO): Promise<void> {
    await this.getUsersList();
    const fresh = this.users().find(u => u.id === user.id) || user;
    this.editUser = { ...fresh };
    this.editOriginalUser = Utils.clone(this.editUser);
    const defaultQuery: SearchQueryDTO = { type: SearchQueryTypes.any_text, value: '' } as TextSearch;
    this.editSettings = {
      overrideAllowBlockList: fresh.overrideAllowBlockList ?? false,
      allowQuery: fresh.allowQuery ?? defaultQuery,
      blockQuery: fresh.blockQuery ?? defaultQuery,
      allowDirectoryList: Utils.clone(fresh.allowDirectoryList ?? []),
      blockDirectoryList: Utils.clone(fresh.blockDirectoryList ?? [])
    } as UserSettingsDTO;
    this.newPassword = '';
    this.confirmNewPassword = '';
    // set after a request: the dialog in this view shows them only once Angular is told
    this.changeDetector.markForCheck();
    this.editModal().show();
  }


  async saveEditUser(): Promise<void> {
    // set together by the edit dialog that calls this
    const editUser = this.editUser;
    const editOriginalUser = this.editOriginalUser;
    if (!editUser || !editOriginalUser) {
      return;
    }
    try {

      // Save role if changed
      if (editUser.role !== editOriginalUser.role) {
        if (!this.canModifyRole(editOriginalUser)) {
          this.notification.error($localize`Can't modify user role`);
          return;
        }
        await this.userSettings.updateRole(editUser);
      }

      // Check password confirmation for edit
      if (this.editPasswordsMismatch) {
        this.notification.error($localize`Passwords do not match`, $localize`Could not save user settings`);
        return;
      }

      const settings: UserSettingsDTO = {
        overrideAllowBlockList: this.editSettings.overrideAllowBlockList,
        allowQuery: this.editSettings.overrideAllowBlockList ? this.editSettings.allowQuery : null,
        blockQuery: this.editSettings.overrideAllowBlockList ? this.editSettings.blockQuery : null,
        allowDirectoryList: this.editSettings.overrideAllowBlockList
          ? (this.editSettings.allowDirectoryList ?? []).filter(rule => rule.value.trim()) : null,
        blockDirectoryList: this.editSettings.overrideAllowBlockList
          ? (this.editSettings.blockDirectoryList ?? []).filter(rule => rule.value.trim()) : null,
      } as UserSettingsDTO;
      if (this.newPassword && this.newPassword.length > 0) {
        settings.newPassword = this.newPassword;
      }
      await this.userSettings.updateSettings(editUser.id, settings);
      this.notification.success($localize`User settings saved successfully`);
      await this.getUsersList();
      this.editModal().hide();
    } catch (e) {
      const err = isErrorDTO(e) ? e : undefined;
      this.notification.error(
        (err?.message ?? errorMessage(e)) + (err?.details ? ', ' + err.details : ''),
        $localize`Could not save user settings`
      );
    }
  }

  private async getUsersList(): Promise<void> {
    try {
      this.users.set(await this.userSettings.getUsers());
    } catch (err) {
      this.users.set([]);
      if ((err as ErrorDTO).code !== ErrorCodes.USER_MANAGEMENT_DISABLED) {
        throw err;
      }
    }
  }

}
