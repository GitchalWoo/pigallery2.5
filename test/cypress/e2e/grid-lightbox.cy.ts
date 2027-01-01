describe('Grid and lightbox navigation', () => {
  const photo = 'app-gallery-grid-photo img[alt="IMG_5910.jpg"]';

  beforeEach(() => {
    cy.request('POST', '/pgapi/user/login', {
      loginCredential: {username: 'admin', password: 'admin', rememberMe: false},
    });
  });

  it('restores the first gallery entry after a keyword search and restores the search on Forward', () => {
    cy.viewport(1000, 560);
    let loadGallery: () => void;
    const heldRequest = new Cypress.Promise<void>(resolve => {
      loadGallery = resolve;
    });
    cy.intercept({method: 'GET', url: '/pgapi/gallery/content/', times: 1}, () => heldRequest).as('initialGallery');
    cy.visit('/gallery/');
    cy.window().its('history.scrollRestoration').should('equal', 'manual');
    cy.get('app-gallery-grid').should('not.exist');
    cy.then(() => loadGallery());
    cy.wait('@initialGallery');

    cy.get(photo, {timeout: 15000}).should('have.class', 'loaded').then(img => {
      const win = img[0].ownerDocument.defaultView!;
      win.scrollBy({top: img[0].getBoundingClientRect().top - 110, behavior: 'instant'});
    });
    cy.get(photo).closest('.photo-container').trigger('mouseenter', {scrollBehavior: false});
    cy.window().its('scrollY').should('be.greaterThan', 200).then(galleryY => {
      cy.contains('.photo-keywords a', 'Berkley').click({force: true, scrollBehavior: false});
      cy.location('pathname').should('match', /^\/search\//);
      cy.get(photo).should('exist');

      cy.go('back');
      cy.location('pathname').should('match', /^\/gallery\/?$/);
      cy.get(photo, {timeout: 15000}).should('have.class', 'loaded');
      cy.window().its('scrollY').should('be.closeTo', galleryY, 40);
      cy.get(photo).should(img => expect(getComputedStyle(img[0]).transitionDuration).to.equal('0s'));

      cy.go('forward');
      cy.location('pathname').should('match', /^\/search\//);
      cy.get(photo).should('exist');
      cy.window().its('scrollY').should('be.closeTo', 0, 4);
    });
  });

  it('opens a photo with Enter and returns from a face search through lightbox history', () => {
    cy.viewport(1000, 560);
    cy.visit('/gallery/');
    cy.get(photo, {timeout: 15000}).scrollIntoView();
    cy.get(photo).closest('.photo-link').focus().closest('.photo-container').should(container => {
      const info = container[0].querySelector('.info');
      expect(info, 'the focused photo info bar').not.to.be.null;
      expect(info!.getBoundingClientRect().bottom).to.be.closeTo(container[0].getBoundingClientRect().bottom, 1);
    });
    cy.press(Cypress.Keyboard.Keys.ENTER);
    cy.get('app-lightbox-controls a.face').contains('Alvin the Squirrel').click({force: true, scrollBehavior: false});
    cy.location('pathname').should('match', /^\/search\//);
    cy.get('app-lightbox-controls').should('not.exist');
    cy.get(photo).should('exist');

    cy.go('back');
    cy.location('pathname').should('match', /^\/gallery\/?$/);
    // The lightbox was its own history entry.
    cy.get('app-lightbox-controls').should('exist');
    cy.go('back');
    cy.location('search').should('not.contain', 'p=');
    cy.get('app-lightbox-controls').should('not.exist');
    cy.get(photo).should(img => {
      const {top, bottom} = img[0].getBoundingClientRect();
      expect(top).to.be.lessThan(img[0].ownerDocument.documentElement.clientHeight);
      expect(bottom).to.be.greaterThan(0);
    });
  });

  it('reveals faces before navigating on touch and zooms on a double tap', () => {
    cy.viewport(390, 700);
    cy.visit('/gallery/?p=IMG_5910.jpg');
    const face = 'app-lightbox-controls a.face';
    const touch = (count: number): void => {
      cy.get(face).contains('Alvin the Squirrel').closest('a').then(link => {
        const element = link[0];
        const {PointerEvent} = element.ownerDocument.defaultView as Window & typeof globalThis;
        for (let tap = 0; tap < count; tap++) {
          for (const type of ['pointerdown', 'pointerup']) {
            element.dispatchEvent(new PointerEvent(type, {
              pointerId: 1, pointerType: 'touch', bubbles: true, button: 0, clientX: 180, clientY: 250,
            }));
          }
        }
      });
    };
    touch(2);
    cy.get('.zoom-progress').should('exist');
    touch(2);
    cy.get('.zoom-progress').should('not.exist');
    touch(1);
    cy.get('.faces-shown .face-name').should('contain.text', 'Alvin the Squirrel');
    cy.location('pathname').should('match', /^\/gallery\/?$/);
    touch(1);
    cy.location('pathname').should('match', /^\/search\//);
    cy.get('app-lightbox-controls').should('not.exist');
  });

  it('fits the video buttons and sliders side by side on a narrow phone', () => {
    cy.viewport(320, 640);
    cy.visit('/gallery/?p=bunny.mp4');
    cy.get('.controls-video').children().should(controls => {
      expect(controls).to.have.length(4);
      let rightEdge = 0;
      for (const control of controls) {
        const bounds = control.getBoundingClientRect();
        expect(bounds.width).to.be.greaterThan(0);
        expect(bounds.left).to.be.at.least(rightEdge);
        rightEdge = bounds.right;
      }
      expect(rightEdge).to.be.at.most(320);
    });
    cy.get('input.video-progress').focus();
    cy.press(Cypress.Keyboard.Keys.RIGHT);
    cy.location('search').should('contain', 'p=bunny.mp4');
  });

  it('lays out the whole Timeline: the scrubber scrolls to a month and back, photo links know their month', () => {
    cy.request('/pgapi/gallery/content/');
    cy.visit('/timeline');
    const scrubber = '.timeline-scrubber[role="slider"]';
    const thisYear = new Date().getFullYear();
    const thisYearRe = new RegExp(`\\b${thisYear}\\b`);
    const thisYearAtRe = new RegExp(`[?&]at=${thisYear}-\\d{2}`);
    // a date header of this year on the screen
    const headerOnScreen = (year: RegExp) => cy.get('app-gallery-grid .group-header', {timeout: 15000}).should(headers => {
      const onScreen = [...headers].filter(h => {
        const r = h.getBoundingClientRect();
        return r.bottom > 0 && r.top < Cypress.config('viewportHeight');
      });
      expect(onScreen.map(h => h.textContent.trim()).join(' | ')).to.match(year);
    });
    cy.get(scrubber, {timeout: 15000}).should(track => {
      expect(Number(track.attr('aria-valuemax'))).to.be.greaterThan(0);
    });
    cy.get('app-gallery-grid-photo', {timeout: 15000}).should('exist');
    headerOnScreen(thisYearRe);

    cy.get(scrubber).focus();
    cy.press(Cypress.Keyboard.Keys.END);
    headerOnScreen(/2008/);
    cy.get('app-gallery-grid-photo img', {timeout: 15000}).should('be.visible');
    cy.location('search').should(search => {
      expect(search, 'a scroll without a reload').to.equal('');
    });

    cy.press(Cypress.Keyboard.Keys.HOME);
    headerOnScreen(thisYearRe);
    cy.get(scrubber).should('have.attr', 'aria-valuenow', '0');

    cy.get('app-gallery-grid-photo a').first().click();
    cy.location('search').should('match', thisYearAtRe).and('match', /[?&]p=/);
  });

  it('keeps a grid size of its own on the Timeline, apart from the folders', () => {
    cy.viewport(1200, 800);
    cy.clearLocalStorage();
    cy.request('/pgapi/gallery/content/');
    cy.visit('/gallery/');
    const galleryToggle = 'app-gallery-navbar #button-grid-size';
    const timelineToggle = '.timeline-navbar #button-grid-size';
    cy.get('app-gallery-grid-photo', {timeout: 15000}).should('exist');
    cy.get(galleryToggle).should('have.class', 'btn-outline-secondary');

    // the Timeline is not a default navbar link
    cy.visit('/timeline');
    cy.get('app-gallery-grid-photo', {timeout: 15000}).first().invoke('outerWidth').then(before => {
      cy.get(timelineToggle).should('have.class', 'btn-outline-secondary').click();
      cy.get('#grid-size-dropdown button[role="menuitem"]').should('have.length', 5).last().click();
      cy.get(timelineToggle).should('have.class', 'btn-secondary');
      cy.get('app-gallery-grid-photo').first().invoke('outerWidth').should('be.greaterThan', before as number);
    });
    // the menu stays left of the scrubber
    cy.get('.timeline-scrubber').then(scrubber => {
      cy.get(timelineToggle).should(toggle => {
        expect(toggle[0].getBoundingClientRect().right).to.be.at.most(scrubber[0].getBoundingClientRect().left);
      });
    });
    cy.window().then(win => {
      expect(win.localStorage.getItem('GRID_SIZE:timeline')).to.equal('50');
    });

    // the folder keeps its own (default) size, and the Timeline's choice is not saved for it
    cy.get('app-frame a.navbar-brand').click();
    cy.location('pathname').should('match', /^\/gallery/);
    cy.get(galleryToggle, {timeout: 15000}).should('have.class', 'btn-outline-secondary');
    cy.window().then(win => {
      expect(Object.keys(win.localStorage).filter(k => k.startsWith('GRID_SIZE:'))).to.deep.equal(['GRID_SIZE:timeline']);
    });

    cy.go('back');
    cy.location('pathname').should('equal', '/timeline');
    cy.get(timelineToggle).should('have.class', 'btn-secondary');
    cy.reload();
    cy.get(timelineToggle, {timeout: 15000}).should('have.class', 'btn-secondary');
    cy.get('app-gallery-navbar').should('not.exist');
  });

  it('keeps the month on the screen when the grid size changes over grey tiles of the Timeline', () => {
    cy.viewport(1200, 800);
    cy.clearLocalStorage();
    // no day gets loaded: all of them stay grey tiles (the demo timeline would load in one request).
    // The responses are delayed past the end of the test. Not a held promise: Cypress fails an intercept
    // whose promise takes longer than defaultCommandTimeout (4 s), which a slow runner reached.
    cy.intercept({method: 'GET', url: '/pgapi/timeline/media*'}, req => {
      req.on('response', res => {
        res.setDelay(60 * 1000);
      });
    });
    cy.visit('/timeline');
    const scrubber = '.timeline-scrubber[role="slider"]';
    cy.get(scrubber, {timeout: 15000}).should(track => {
      expect(Number(track.attr('aria-valuemax'))).to.be.greaterThan(0);
    });
    cy.get('app-gallery-grid .grid-skeleton', {timeout: 15000}).should('exist');
    cy.get('app-gallery-grid-photo').should('not.exist');
    cy.get(scrubber).focus();
    cy.press(Cypress.Keyboard.Keys.END);
    cy.get(scrubber).type('{uparrow}{uparrow}');
    cy.get(scrubber).invoke('attr', 'aria-valuenow').then(month => {
      expect(Number(month)).to.be.greaterThan(0);
      // the frame may hide its bar after the jump: the menu is clicked where it is
      cy.get('.timeline-navbar #button-grid-size').click({force: true});
      // medium to extra large: the page gets about three times higher, the same scroll position would be a newer month
      cy.get('#grid-size-dropdown button[role="menuitem"]').last().click({force: true});
      cy.window().its('localStorage').invoke('getItem', 'GRID_SIZE:timeline').should('equal', '50');
      // a scroll event updates the month of the scrubber from the screen
      cy.window().then(win => win.scrollBy({top: 1, behavior: 'instant'}));
      cy.get(scrubber).should('have.attr', 'aria-valuenow', month);
    });
  });
});
