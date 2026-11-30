// The e2e server serves the demo/images folder.
// timestamps has big_ben.jpg, dupl is an other directory next to it (without big_ben.jpg).
const SEARCH_FILE_NAME = 103; // SearchQueryTypes.file_name
const EXACT_MATCH = 1; // TextSearchQueryMatchTypes.exact_match

// directory listing only, not the media (e.g.: content/dir/photo.jpg/320)
const contentUrl = /\/pgapi\/gallery\/content\/(?![^?]*\.\w+\/\d+)/;

const login = () => {
  cy.visit('/');
  cy.get('#username').type('admin');
  cy.get('#password').clear();
  cy.get('#password').type('admin');
  cy.intercept({
    method: 'Get',
    url: '/pgapi/gallery/content/',
  }).as('getContent');
  cy.get('form#form button[type="submit"]').click();
  cy.wait('@getContent');
};

/**
 * Intercepts the requests without caching, so the server always answers with the content.
 */
const interceptNoCache = (alias: string, url: string | RegExp) => {
  cy.intercept({
    method: 'Get',
    url,
  }, (req) => {
    // Remove caching headers to force a 200 OK response from the server
    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];
  }).as(alias);
};

const expectContent = (alias: string) => {
  cy.wait(`@${alias}`).then((interception) => {
    expect(interception.response!.statusCode).to.eq(200);
    assert.isNotNull(interception.response!.body, 'API call has data');
    assert.notExists(interception.response!.body?.error, 'API call has no error: ' + JSON.stringify(interception.response!.body?.error) + ' ' + interception.request.url);
  });
};

const openDirectory = (dir: string) => {
  interceptNoCache('getDirectory', contentUrl);
  cy.visit('/gallery/' + dir);
  expectContent('getDirectory');
};

/**
 * Creates a sharing from the share dialog of the current view and returns its link.
 */
const createSharing = (options: { password?: string, recursive?: boolean, preventDownload?: boolean } = {}): Cypress.Chainable<string> => {
  cy.get('button#shareButton').click();
  // the dialog keeps its settings while the page is open
  cy.get('body').then(($body) => {
    if ($body.find('input#share-recursive').length > 0) {
      cy.get('input#share-recursive')[options.recursive ? 'check' : 'uncheck']({force: true});
    }
  });
  if (options.password) {
    cy.get('input#share-password').type(options.password, {force: true});
  }
  if (options.preventDownload) {
    cy.get('input#share-prevent-download').check({force: true});
  }
  cy.get('button#getShareButton').click();
  cy.get('input#shareLink').should('contain.value', 'http');
  return cy.get('input#shareLink').invoke('val').then((link) => {
    cy.get('button.btn-close').click();
    return cy.wrap(link as unknown as string);
  });
};

const logout = () => {
  cy.get('button#button-frame-menu').click();
  cy.get('#dropdown-frame-menu  ng-icon[name="ionLogOutOutline"]').click({scrollBehavior: false});
};

/**
 * Opens a sharing without password as a guest (not logged in user).
 */
const openSharingAsGuest = (link: string, alias: string, url: string | RegExp) => {
  logout();
  cy.get('#username').should('be.visible');
  interceptNoCache(alias, url);
  cy.visit(link);
  cy.get('app-gallery', {timeout: 15000}).should('exist');
  expectContent(alias);
};

describe('Share', () => {
  beforeEach(() => {
    cy.viewport(1200, 600);
    login();
  });

  describe('Directory sharing', () => {

    it('Open no password sharing', () => {
      openDirectory('timestamps');
      createSharing().then((link) => {
        openSharingAsGuest(link, 'getSharedContent', contentUrl);

        cy.location('pathname').should('eq', new URL(link).pathname);
        cy.get('.photo-container img[alt="big_ben.jpg"]');
        // the parents are shown, but they can't be opened
        cy.get('#directory-path li').first().find('a').should('not.exist');
        cy.get('#directory-path li').last().should('contain.text', 'timestamps');
      });
    });

    it('Open password protected sharing', () => {
      openDirectory('timestamps');
      createSharing({password: 'secret'}).then((link) => {
        logout();
        cy.get('#username').should('be.visible');
        interceptNoCache('getSharedContent', contentUrl);
        cy.visit(link);
        cy.location('pathname').should('eq', new URL(link).pathname);
        cy.get('input#password').should('have.attr', 'autocomplete', 'current-password');
        cy.get('input#password').type('secret');
        cy.get('button#button-share-login').click();

        cy.get('app-gallery', {timeout: 15000}).should('exist');
        expectContent('getSharedContent');
        cy.location('pathname').should('eq', new URL(link).pathname);
        cy.get('.photo-container img[alt="big_ben.jpg"]');
      });
    });

    it('rejects an incorrect password for a protected share', () => {
      openDirectory('timestamps');
      createSharing({password: 'secret'}).then(link => {
        logout();
        cy.get('#username').should('be.visible');
        cy.visit(link);
        cy.get('input#password').type('incorrect-password');
        cy.get('button#button-share-login').click();
        cy.get('.error-message').should('be.visible');
        cy.get('app-share-login').should('exist');
      });
    });

    it('Open password protected sharing with logged in user', () => {
      openDirectory('timestamps');
      createSharing({password: 'secret'}).then((link) => {
        interceptNoCache('getSharedContent', contentUrl);
        cy.visit(link);

        cy.get('.mb-0 > :nth-child(1) > .nav-link').contains('Gallery');
        expectContent('getSharedContent');
        cy.url().should('include', '/gallery/timestamps');
      });
    });

    it('Sharing without subfolders should not open subfolders', () => {
      createSharing().then((link) => {
        openSharingAsGuest(link, 'getSharedContent', contentUrl);

        cy.get('.photo-container img[alt="IMG_5910.jpg"]');
        cy.get('app-gallery-directory').should('not.exist');
        // not available directories look like not existing ones. The app sends the sharing key with every
        // request while sharing; the session cookie it also sets may not be in the cookie jar yet.
        const sk = new URL(link).pathname.split('/').pop() ?? '';
        cy.request({url: '/pgapi/gallery/content/timestamps', qs: {sk}, failOnStatusCode: false})
          .its('status').should('eq', 404);
        cy.request({url: '/pgapi/gallery/content/not_existing_dir', qs: {sk}, failOnStatusCode: false})
          .its('status').should('eq', 404);
        // the app navigates back to the shared directory
        cy.visit('/gallery/timestamps');
        cy.url().should('not.include', 'timestamps');
        cy.get('.photo-container img[alt="IMG_5910.jpg"]');
      });
    });

    it('Sharing with subfolders should open subfolders', () => {
      createSharing({recursive: true}).then((link) => {
        openSharingAsGuest(link, 'getSharedContent', contentUrl);

        interceptNoCache('getSubDir', /\/pgapi\/gallery\/content\/timestamps/);
        cy.get('app-gallery-directory .directory-name').contains('timestamps').click();
        expectContent('getSubDir');
        cy.get('.photo-container img[alt="big_ben.jpg"]');
        cy.go('back');
        cy.location('pathname').should('eq', new URL(link).pathname);
        cy.get('app-gallery-directory .directory-name').contains('timestamps').should('be.visible');
      });
    });

    it('Share dialog should list the sharings with and without subfolders', () => {
      // other tests might have shared this directory already
      cy.request('/pgapi/share/listAll').then((resp) => {
        const before = resp.body.result.filter((s: { directoryQuery?: { value: string } }) =>
          ['timestamps', 'timestamps/*'].includes(s.directoryQuery?.value ?? '')).length;

        openDirectory('timestamps');
        createSharing();
        createSharing({recursive: true});

        cy.get('button#shareButton').click();
        cy.get('button.list-shares-button .badge').should('have.text', (before + 2).toString());
        cy.get('button.list-shares-button').click();
        cy.get('modal-container .modal-footer table tbody tr').should('have.length', before + 2);
        cy.get('modal-container .modal-footer table tbody tr').contains('td', 'Yes');
        cy.get('modal-container .modal-footer table tbody tr').contains('td', 'No');
        cy.window().then(win => cy.stub(win.navigator.clipboard, 'writeText').as('copyLink').resolves());
        cy.get('modal-container .modal-footer table tbody tr').first().within(() => {
          cy.get('a').invoke('attr', 'href').then(link => {
            cy.get('button[aria-label="Copy link"]').click();
            cy.get('@copyLink').should('have.been.calledWith', link);
          });
        });

        // the list does not depend on the subfolder switch
        cy.get('input#share-recursive').uncheck({force: true});
        cy.get('modal-container .modal-footer table tbody tr').should('have.length', before + 2);
      });
    });
  });

  describe('Search sharing', () => {
    it('Open search sharing', () => {
      const query = {type: SEARCH_FILE_NAME, value: 'big_ben.jpg', matchType: EXACT_MATCH};
      interceptNoCache('getSearch', '/pgapi/search/*');
      cy.visit('/search/' + encodeURIComponent(JSON.stringify(query)));
      expectContent('getSearch');

      createSharing().then((link) => {
        openSharingAsGuest(link, 'getSharedContent', '/pgapi/search/*');

        cy.location('pathname').should('eq', new URL(link).pathname);
        cy.get('.photo-container img[alt="big_ben.jpg"]');
        // only the directories with shared photos (and their parents) can be opened
        cy.request({url: '/pgapi/gallery/content/timestamps', failOnStatusCode: false})
          .its('status').should('eq', 200);
        cy.request({url: '/pgapi/gallery/content/', failOnStatusCode: false})
          .its('status').should('eq', 200);
        cy.request({url: '/pgapi/gallery/content/dupl', failOnStatusCode: false})
          .its('status').should('eq', 404);
      });
    });
  });

  describe('Logout', () => {
    it('Logout from no password sharing should go to the login page', () => {
      openDirectory('timestamps');
      createSharing().then((link) => {
        openSharingAsGuest(link, 'getSharedContent', contentUrl);

        logout();
        cy.url().should('include', '/login');
        cy.url().should('not.include', 'shareLogin');
        cy.get('#username');
        // the sharing is dropped
        cy.visit('/');
        cy.url().should('include', '/login');
        cy.get('#username');
      });
    });

    it('Logout from password protected sharing should go to the sharing login', () => {
      openDirectory('timestamps');
      createSharing({password: 'secret'}).then((link) => {
        logout();
        cy.get('#username').should('be.visible');
        cy.visit(link);
        cy.get('input#password').type('secret');
        cy.get('button#button-share-login').click();
        cy.get('app-gallery', {timeout: 15000}).should('exist');

        logout();
        cy.location('pathname').should('eq', new URL(link).pathname);
        cy.get('input#password');
      });
    });
  });

  it('shows the invalid link page and keeps the URL after reload', () => {
    logout();
    cy.get('#username').should('be.visible');
    const entry = '/share/unknown-p04-key?play=true';
    cy.visit(entry);
    cy.get('app-invalid-sharing').should('contain.text', 'This link is invalid or has expired.');
    cy.location('pathname').should('eq', '/share/unknown-p04-key');
    cy.location('search').should('eq', '?play=true');
    cy.reload();
    cy.get('app-invalid-sharing').should('contain.text', 'This link is invalid or has expired.');
    cy.location('pathname').should('eq', '/share/unknown-p04-key');
  });

  it('replaces an open share with the invalid-link page when the link expires', () => {
    cy.getCookie('pigallery2-csrf-token').then(cookie => {
      cy.request({
        method: 'POST',
        url: '/pgapi/share/timestamps',
        headers: {'PI-GALLERY2-CSRF-TOKEN': cookie!.value},
        body: {createSharing: {valid: 15_000}},
      }).then(response => {
        expect(response.body.error).to.equal(null);
        const entry = '/share/' + response.body.result.sharingKey;
        openSharingAsGuest(entry + '?auInt=1', 'getExpiringContent', contentUrl);
        cy.get('.photo-container img[alt="big_ben.jpg"]').should('be.visible');
        cy.get('app-invalid-sharing', {timeout: 20_000}).should('contain.text', 'This link is invalid or has expired.');
        cy.location('pathname').should('eq', entry);
      });
    });
  });

  it('blocks direct downloads and hides download controls for a preview-only share', () => {
    openDirectory('timestamps');
    createSharing({preventDownload: true}).then(link => {
      openSharingAsGuest(link, 'getSharedContent', contentUrl);
      cy.get('a[href*="/gallery/zip/"]').should('not.exist');
      cy.request({url: '/pgapi/gallery/content/timestamps/big_ben.jpg', failOnStatusCode: false})
        .its('status').should('eq', 403);
      cy.get('.photo-container img[alt="big_ben.jpg"]').first().click();
      cy.get('app-lightbox-controls #button-basic').click();
      cy.get('app-lightbox-controls a[download]').should('not.exist');
    });
  });

  it('shows the full-screen message for an empty photo frame', () => {
    const query = {type: SEARCH_FILE_NAME, value: 'P04 does not match a photo', matchType: EXACT_MATCH};
    cy.visit('/search/' + encodeURIComponent(JSON.stringify(query)) + '?play=true&auInt=1');
    cy.get('.empty-frame').should('be.visible').and('contain.text', 'No photos match this frame.');
  });
});
