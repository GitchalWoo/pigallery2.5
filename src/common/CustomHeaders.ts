export class CustomHeaders {
  public static dataVersion = 'PI-GALLERY2-DATA-VERSION';
  public static appVersion = 'PI-GALLERY2-APP-VERSION';
  public static csrfToken = 'PI-GALLERY2-CSRF-TOKEN';
  // id of the account the app is signed in as: with optional login, the server answers 401 instead of serving
  // the visitor when that account has no session (AuthenticationMWs.authenticate)
  public static account = 'PI-GALLERY2-ACCOUNT';
}
