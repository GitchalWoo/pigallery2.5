import {UserRoles} from '../../../src/common/entities/UserDTO';

describe('Optional login', () => {
  function openMenu(): Cypress.Chainable<JQuery<HTMLElement>> {
    cy.get('#button-frame-menu').click();
    return cy.get('#dropdown-frame-menu');
  }

  it('browses as a visitor, signs in, opens Users settings, and signs out', function () {
    // This smoke test uses a server configured with optional login and the Guest visitor role.
    cy.request({url: '/pgapi/user/me', failOnStatusCode: false}).then(({status, body}) => {
      if (status === 401 || body.result?.role !== UserRoles.Guest) {
        this.skip();
      }
    });

    cy.visit('/');
    cy.location('pathname').should('not.include', '/login');
    openMenu().contains('button', 'Log in').click({scrollBehavior: false});
    cy.location('pathname').should('eq', '/login');
    cy.get('#username').type('admin');
    cy.get('#password').type('admin');
    cy.get('form#form button[type="submit"]').click();
    cy.location('pathname').should('not.include', '/login');

    cy.reload();
    openMenu().find('a[href="/admin"]').click({scrollBehavior: false});
    cy.get('app-settings-users').contains('User list').should('exist');

    openMenu().contains('button', 'Logout').click({scrollBehavior: false});
    cy.location('pathname').should('not.match', /\/(admin|login)(?:\/|$)/);
    openMenu().contains('button', 'Log in').should('exist');
    cy.request('/pgapi/user/me').its('body.result').should('include', {name: 'Guest', role: UserRoles.Guest});
  });
});
