describe('HTTP security', () => {
  const login = () => {
    cy.visit('/login');
    cy.get('#username').type('admin');
    cy.get('#password').type('admin', {log: false});
    cy.get('form#form button[type="submit"]').click();
    cy.location('pathname').should('include', '/gallery');
  };

  it('serves the enforced policy and displays the gallery blog and map', () => {
    cy.request('/login').its('headers').then(headers => {
      expect(headers['content-security-policy']).to.contain("frame-ancestors 'self'");
      expect(headers['content-security-policy-report-only']).to.be.undefined;
      expect(headers['x-frame-options']).to.equal('SAMEORIGIN');
    });
    const galleryOrigin = new URL(Cypress.config('baseUrl')!).origin;
    cy.intercept('https://*.tile.openstreetmap.org/**', req => {
      req.redirect(galleryOrigin + '/icon.png', 302);
    }).as('tile');
    login();
    cy.get('app-gallery-blog .btn-blog-details').first().click();
    cy.contains('app-gallery-blog markdown h1', 'Blog').should('be.visible');
    cy.get('app-gallery-map').scrollIntoView();
    cy.wait('@tile').its('request.headers.referer').should('eq', galleryOrigin + '/');
    cy.get('app-gallery-map img.leaflet-tile-loaded').should('exist');
  });

  it('saves server settings with the browser CSRF token', () => {
    login();
    const title = '#Server input[id$="page-title"]';
    // The form fills its fields when the settings arrive: editing before that would type into the
    // empty field and get overwritten (or read the old title too early).
    cy.intercept('GET', '/pgapi/settings').as('loadSettings');
    cy.intercept('PUT', '/pgapi/settings').as('settings');
    cy.visit('/admin');
    cy.wait('@loadSettings');
    cy.get(title).should('not.have.value', '').invoke('val').then(value => {
      cy.get(title).clear().type('FI1 verification');
      cy.contains('#Server button', 'Save').click();
      cy.wait('@settings').its('response.statusCode').should('eq', 200);
      cy.reload();
      cy.wait('@loadSettings');
      cy.get(title).should('have.value', 'FI1 verification').clear().type(String(value));
      cy.contains('#Server button', 'Save').click();
      cy.wait('@settings').its('response.statusCode').should('eq', 200);
    });
  });

  it('uploads an image by drag-and-drop', () => {
    login();
    cy.intercept('POST', '/pgapi/upload/emptydirectory').as('upload');
    cy.visit('/gallery/emptydirectory');
    // the gallery accepts a drop only once the folder has loaded (canUpload); a drop before that is lost.
    // The menu offers Upload on the same condition, also when an earlier run left a file in the folder.
    cy.get('#button-frame-menu').click();
    cy.get('#dropdown-frame-menu').should('contain.text', 'Upload');
    cy.get('#button-frame-menu').click();
    cy.get('#dropdown-frame-menu').should('not.exist');
    cy.get('app-gallery').selectFile({
      contents: 'demo/images/IMG_1252.jpg',
      fileName: `fi1-upload-${Date.now()}.jpg`,
      mimeType: 'image/jpeg',
    }, {action: 'drag-drop'});
    cy.wait('@upload').its('response.statusCode').should('eq', 200);
  });
});
