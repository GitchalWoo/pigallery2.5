describe('Localized frontend bundles', () => {
  it('loads admin and gallery lazy routes when switching Polish → English → Polish', function () {
    // The default CI fixture builds English only. Run this spec with at least en,pl.
    cy.request({url: '/pl/', followRedirect: false, failOnStatusCode: false}).then(({status}) => {
      if (status === 404) this.skip();
      expect(status).to.equal(302);
    });

    cy.request('POST', '/pgapi/user/login', {
      loginCredential: {username: 'admin', password: 'admin', rememberMe: false},
    });

    for (const [page, selector] of [['/admin', 'app-admin'], ['/gallery/dupl', 'app-gallery-grid-photo']]) {
      for (const locale of ['pl', 'en', 'pl']) {
        cy.visit(`/${locale}${page}`);
        cy.location('pathname').should('eq', page);
        cy.get('html').should('have.attr', 'lang', locale);
        cy.get(selector).should('exist');
        cy.get(`script[type="module"][src^="${locale}.main-"]`).should('exist');
      }
    }
  });
});
