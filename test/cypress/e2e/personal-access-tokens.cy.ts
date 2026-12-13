const signIn = (username: string, password: string) => {
  cy.get('#username').clear().type(username);
  cy.get('#password').clear().type(password);
  cy.intercept({method: 'GET', url: '/pgapi/gallery/content/'}).as('getContent');
  cy.get('form#form button[type="submit"]').click();
  cy.wait('@getContent');
};

const logout = () => {
  cy.intercept({method: 'POST', url: '/pgapi/user/logout'}).as('logoutReq');
  cy.get('#button-frame-menu').click({scrollBehavior: false});
  cy.contains('#dropdown-frame-menu button', 'Logout').click({scrollBehavior: false});
  cy.wait('@logoutReq');
  cy.location('pathname').should('include', '/login');
};

type ApiCall = (method: string, url: string, body?: Cypress.RequestOptions['body']) => Cypress.Chainable<Cypress.Response<{result: unknown}>>;

/**
 * Logs in as admin over the API with a session of its own and passes a function that calls the API with it.
 * Used before the app opens a page and after the test, so no request of the app is in flight: a response of one could
 * replace the session cookie between the login and the call (the call then answered 401 in CI).
 */
const asAdmin = (calls: (api: ApiCall) => void): void => {
  cy.clearCookies();
  cy.request({method: 'POST', url: '/pgapi/user/login', body: {loginCredential: {username: 'admin', password: 'admin'}}});
  cy.getCookie('pigallery2-csrf-token').then((csrf) => {
    calls((method, url, body) => cy.request<{result: unknown}>({method, url, body, headers: {'X-CSRF-TOKEN': csrf!.value}}));
  });
};

describe('Personal access tokens', () => {
  const secondUser = {name: 'pat-e2e-user', password: 'pat-e2e-password', role: 2}; // UserRoles.User

  const deleteSecondUser = (api: ApiCall): void => {
    api('GET', '/pgapi/user/list').then((listRes) => {
      const existing = (listRes.body.result as {id: number; name: string}[]).find(u => u.name === secondUser.name);
      if (existing) {
        api('DELETE', `/pgapi/user/${existing.id}`);
      }
    });
  };

  // A second non-admin account for the cross-user isolation checks, created before the app opens a page
  before(() => {
    asAdmin((api) => {
      deleteSecondUser(api);
      api('PUT', '/pgapi/user', {newUser: secondUser});
    });
    cy.clearCookies();
  });

  after(() => {
    asAdmin(deleteSecondUser);
  });

  it('manages tokens in My profile, isolates users, and allows admin revocation only', () => {
    cy.visit('/login');
    signIn('admin', 'admin');

    // My profile link appears above Logout in the gallery menu
    cy.get('#button-frame-menu').click({scrollBehavior: false});
    cy.contains('#dropdown-frame-menu a', 'My profile').should('be.visible').click({scrollBehavior: false});
    cy.location('pathname').should('include', '/profile');

    // Default preset is Read only; Album curator is available for Admin
    cy.get('#pat-preset option').should('have.length', 2);
    cy.get('#pat-name').type('Admin Curator Token');
    cy.get('#pat-preset').select('Album curator');
    cy.contains('Albums are shared').should('be.visible');
    cy.get('[data-testid="pat-create-submit"]').click();

    // One-time secret banner is shown and not persisted in browser storage
    cy.get('[data-testid="pat-secret-value"]').invoke('val').then((secret) => {
      expect(String(secret)).to.match(/^pg2_pat_/);
      cy.window().then((win) => {
        expect(JSON.stringify(win.localStorage)).to.not.include(String(secret));
        expect(JSON.stringify(win.sessionStorage)).to.not.include(String(secret));
      });
      cy.request({
        method: 'GET',
        url: '/pgapi/token/me',
        headers: {Authorization: `Bearer ${String(secret)}`},
      }).then((res) => {
        expect(res.status).to.equal(200);
        expect(res.body.result.name).to.equal('Admin Curator Token');
        expect(res.body.result.scopes).to.include('albums:create');
      });
    });

    // Reload hides the one-time secret while keeping the token in the table
    cy.reload();
    cy.get('[data-testid="pat-secret-banner"]').should('not.exist');
    cy.contains('td', 'Admin Curator Token').should('be.visible');

    // Rotate and verify new secret
    cy.get('[data-testid="pat-rotate-btn"]').first().click();
    cy.get('[data-testid="pat-rotate-confirm"]').click();
    cy.get('[data-testid="pat-secret-value"]').invoke('val').should('match', /^pg2_pat_/);

    // Log in as a second non-admin user: cannot see Admin's tokens or Album curator preset
    logout();
    signIn(secondUser.name, secondUser.password);
    cy.get('#button-frame-menu').click({scrollBehavior: false});
    cy.contains('#dropdown-frame-menu a', 'My profile').click({scrollBehavior: false});
    cy.location('pathname').should('include', '/profile');

    cy.contains('Admin Curator Token').should('not.exist');
    cy.get('#pat-preset option').should('have.length', 1);
    cy.get('#pat-name').type('User ReadOnly Token');
    cy.get('[data-testid="pat-create-submit"]').click();

    cy.get('[data-testid="pat-secret-value"]').invoke('val').then((userSecret) => {
      // Log back in as Admin and revoke the second user's token from Administration
      logout();
      signIn('admin', 'admin');
      cy.visit('/admin');
      cy.get('[data-testid="admin-pat-table"]').should('be.visible');
      cy.contains('[data-testid="admin-pat-table"] tr', 'User ReadOnly Token').within(() => {
        cy.contains('td', secondUser.name).should('be.visible');
        cy.get('[data-testid="admin-pat-revoke-btn"]').click();
        cy.get('[data-testid="admin-pat-revoke-confirm"]').click();
      });
      cy.contains('[data-testid="admin-pat-table"]', 'User ReadOnly Token').should('not.exist');

      // Revoked token immediately returns 401
      cy.request({
        method: 'GET',
        url: '/pgapi/token/me',
        headers: {Authorization: `Bearer ${String(userSecret)}`},
        failOnStatusCode: false,
      }).then((res) => {
        expect(res.status).to.equal(401);
      });
    });

    // Clean up admin's own token (after() deletes the test user, and its tokens with it)
    cy.visit('/profile');
    cy.contains('tr', 'Admin Curator Token').within(() => {
      cy.get('[data-testid="pat-revoke-btn"]').click();
    });
    cy.get('[data-testid="pat-revoke-confirm"]').click();
    cy.contains('Admin Curator Token').should('not.exist');
  });
});
