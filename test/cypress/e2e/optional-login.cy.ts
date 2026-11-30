import {UserRoles} from '../../../src/common/entities/UserDTO';

describe('Optional login', () => {
  function openMenu(): Cypress.Chainable<JQuery<HTMLElement>> {
    cy.get('#button-frame-menu').click();
    return cy.get('#dropdown-frame-menu');
  }

  // This spec uses a server configured with optional login and the Guest visitor role.
  function skipUnlessGuestVisitor(test: Mocha.Context): void {
    cy.request({url: '/pgapi/user/me', failOnStatusCode: false}).then(({status, body}) => {
      if (status === 401 || body.result?.role !== UserRoles.Guest) {
        test.skip();
      }
    });
  }

  function signInAsAdmin(): void {
    cy.get('#username').type('admin');
    cy.get('#password').type('admin');
    cy.get('form#form button[type="submit"]').click();
    cy.location('pathname').should('not.include', '/login');
  }

  // Responses still on their way may set the cookie again: clear until it is gone.
  function endSession(attempt = 0): void {
    cy.wait(500);
    cy.clearCookies();
    cy.getCookie('pigallery2-session').then((cookie) => {
      if (cookie && attempt < 10) {
        endSession(attempt + 1);
      } else {
        expect(cookie).to.equal(null);
      }
    });
  }

  it('browses as a visitor, signs in, opens Users settings, and signs out', function () {
    skipUnlessGuestVisitor(this);

    cy.visit('/');
    cy.location('pathname').should('not.include', '/login');
    openMenu().contains('button', 'Log in').click({scrollBehavior: false});
    cy.location('pathname').should('eq', '/login');
    signInAsAdmin();

    cy.reload();
    openMenu().find('a[href="/admin"]').click({scrollBehavior: false});
    cy.get('app-settings-users').contains('User list').should('exist');

    openMenu().contains('button', 'Logout').click({scrollBehavior: false});
    cy.location('pathname').should('not.match', /\/(admin|login)(?:\/|$)/);
    openMenu().contains('button', 'Log in').should('exist');
    cy.request('/pgapi/user/me').its('body.result').should('include', {name: 'Guest', role: UserRoles.Guest});
  });

  it('leaves the account when its session ends, after the thumbnails loaded as the visitor', function () {
    skipUnlessGuestVisitor(this);
    cy.visit('/login');
    signInAsAdmin();
    cy.get('app-gallery-directories.directories > app-gallery-directory').contains('dupl').should('exist');
    openMenu().find('a[href="/admin"]').should('exist');
    cy.get('body').type('{esc}');

    endSession();
    // the app's next request names the account: it answers 401 instead of serving the visitor
    cy.intercept('GET', '/pgapi/gallery/content/dupl*').as('content');
    cy.get('app-gallery-directories.directories > app-gallery-directory').contains('dupl').click();
    cy.wait('@content').its('response.statusCode').should('eq', 401);

    // the page starts again as the visitor and says why
    cy.get('app-toast-card[data-toast-type=warning]').should('be.visible');
    cy.location('pathname').should('not.include', 'dupl');
    openMenu().contains('button', 'Log in').should('exist');
    cy.get('#dropdown-frame-menu a[href="/admin"]').should('not.exist');
    cy.request({url: '/pgapi/user/list', failOnStatusCode: false}).its('status').should('eq', 403);
  });
});
