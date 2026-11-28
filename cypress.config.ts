import {defineConfig} from 'cypress';

export default defineConfig({
  experimentalCspAllowList: ['default-src', 'script-src', 'frame-src', 'form-action'],

  e2e: {
    baseUrl: 'http://localhost:8090',
    allowCypressEnv: false,
    supportFile: 'test/cypress/support/e2e.ts',
    specPattern: 'test/cypress/e2e/**/*.cy.ts',
    fixturesFolder: false,
    screenshotsFolder: 'test/cypress/screenshots',
    downloadsFolder: 'test/cypress/downloads',
  },
});
