// S3: the fork's own toasts (ngx-toastr replaced) and the clipboard fallback of plain http installs
describe('Toasts and copying', () => {
  beforeEach(() => {
    cy.request('POST', '/pgapi/user/login', {
      loginCredential: {username: 'admin', password: 'admin', rememberMe: false},
    });
  });

  const toast = 'app-toast-container app-toast-card';

  it('copies a sharing link on plain http and says so', () => {
    cy.viewport(1200, 600);
    cy.visit('/gallery/timestamps');
    cy.get('.photo-container img[alt="big_ben.jpg"]').should('exist');
    let copied: string | null = null;
    cy.window().then(win => {
      // plain http (not localhost): no navigator.clipboard, only the copy command of a selected text
      Object.defineProperty(win, 'isSecureContext', {configurable: true, value: false});
      cy.stub(win.document, 'execCommand').as('copyCommand').callsFake((command: string) => {
        copied = win.document.querySelector('textarea')!.value;
        return command === 'copy';
      });
    });
    cy.get('button#shareButton').click();
    cy.get('button#getShareButton').click();
    cy.get('input#shareLink').should('contain.value', 'http');
    // without the clipboard API, the dialog does not copy by itself: that needs a click
    cy.get('@copyCommand').should('not.have.been.called');
    cy.get('button#copyButton').click();
    cy.get('@copyCommand').should('have.been.calledOnceWith', 'copy');
    cy.get('input#shareLink').invoke('val').then(link => {
      expect(copied).to.equal(link);
    });
    cy.get('textarea[readonly]').should('not.exist');
    cy.get(toast + '[data-toast-type=success]').should('be.visible')
      .and('contain.text', 'Sharing link has been copied to clipboard');
  });

  it('shows a toast above the lightbox, inside a phone screen, and hides it after 5 s', () => {
    cy.viewport(390, 844);
    // a photo that is gone: the lightbox shows the first one and says so
    cy.visit('/gallery/?p=not-there.jpg');
    cy.get('app-lightbox-controls').should('exist');
    cy.get(toast + '[data-toast-type=info]').should('be.visible')
      .and('contain.text', 'The photo is not available anymore').then($card => {
        const card = $card[0];
        const rect = card.getBoundingClientRect();
        expect(rect.left).to.be.at.least(0);
        expect(rect.right).to.be.at.most(390);
        // nothing of the lightbox covers it
        const top = card.ownerDocument.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        expect(card.contains(top)).to.equal(true);
      });
    cy.get(toast, {timeout: 8000}).should('not.exist');
  });
});
