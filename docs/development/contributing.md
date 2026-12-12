# PiGallery2 Contribution guide (draft)

## Intro

PiGallery2 has grown beyond what one person can maintain alone. Community contributions as extension or pull requests (PRs) are highly welcome!

To keep development organized, please follow our feature workflow and rule of thumb before writing code.

!!! info "Feature Contribution Workflow"
    1. As an Extension: If possible, implement your new feature entirely as an isolated [extension](extensions.md).
    2. Improve Extension Support: If the current architecture doesn't support your extension, send a PR to improve extension support first, then add your feature as an extension.
    3. Consult the Maintainer: If adding extension support is not technically possible, open an issue to consult with the maintainer first before making changes to the core code.

!!! warning "Before Submitting a PR"
    Always open an issue/ticket first to discuss your planned changes. This ensures your hard work aligns with the project roadmap and can be safely merged!


## How to develop

1. Download the source files
2. Use Node.js **>=26.12.0 <27** and npm **11.20.0**. With nvm, run
   `nvm install && nvm use`, then `npm install --global npm@11.20.0` and
   install dependencies with `npm ci`. Reinstall dependencies when changing
   Node major versions so native modules match the active runtime.
3. Build client  `npm run run-dev`
   * This will build the client with english localization and will keep building if you change the source files. 
   * Note: This process does not exit, so you need another terminal to run the next step.
4. Build the backend `npm run build-backend`
   * This runs `tsc` that transpiles `.ts` files to `.js` so node can run them. 
     * To rebuild on change run `tsc -w`
   * Note: you can skip this test if you use and IDE that supports typescript (e.g.: webstorm, vscode)
5. Run the server `npm start`

For a one-off production build, use `npm run build-en` for English only or
`npm run build` for all locales. The backend serves the frontend from `dist/`.

### Build and release tooling

Build tasks use native Node scripts in `scripts/`.

- `npm run create-release` builds all locales and the CommonJS backend into
  `release/`, then writes `pigallery2.zip`. It replaces previous generated release
  output. Limit locales with `-- --languages=en,pl`.
- Docker uses `npm run create-release -- --skip-opt-packages=ffmpeg-static,ffprobe-static --force-opt-packages`
  to omit bundled FFmpeg binaries and require the remaining optional packages.
- `npm run extract-locale` extracts `locale.source.xlf`;
  `npm run extract-locale && node scripts/import-upstream-translations.mjs <upstream-ref> --sync locale.source.xlf` adds missing messages to existing translations without overwriting existing ones (limit locales with `--locales pl,de`).
- `npm run update-translation` uses the existing Google translation tool (limit locales with `-- --languages=pl,de`);
  `npm run add-translation -- fi` creates a new translation file. Register a new
  locale in `angular.json` before building it.
- `npm run generate-man` rebuilds the backend and regenerates
  `docs/user-guide/configuration.md`.
- `npm run test-tooling` checks localized bundles and release manifest options.

## Developer docs

### Project structure
Overview:
```
|-- benchmark --A benchmark tool to test the speed of the app (not needed for development)
|-- demo -- contains some sample photo for https://pigallery2.onrender.com/  (not needed for development)
|-- docker -- contains all docker and docker realted configurations (this is the recommended way for app deplyoment)
|-- docs -- webpage for http://bpatrik.github.io/pigallery2/

|-- src -- contains the rource files <-------- This is what you need
|-- test -- contains the unit and integration tets <----- be nice and write tests to your feature
```

Source structure:
```
|-- src -- contains the rource files <-------- This is what you need
  |-- backend -- nodejs backend code
  |-- common -- shared files (mostly DTOs) between the frontend and the backend
  |-- frontend -- angular based frontend
```

Backend structure:
```
|-- src -- contains the rource files <-------- This is what you need
  |-- backend -- nodejs backend code
    |-- middlewares -- contains the middlewares. These make minimal input validation and transforamtion
    |-- model -- contains the business logic
	  |-- database -- these return with the gallery related data
	    |-- interfaces -- common, database independent inerfaces
		|-- memory -- business logic for memory "database"
		|-- sql  -- business logic for sql database
	  |-- diagnostics -- contains the checks for the startup diagnostics (checks if all the settings are valid, all packeges are avaiale, image folder exists, etc.)
      |-- fileprocessing -- photo and video converting code
      |-- jobs -- code about job scheduling (crontab like feature)	  
	  |-- threading -- code that runs on a separate threading
	    |-- DiskManagerWorker.ts -- scans a direcory
		|-- Metadataloader.ts -- parses a photo / video for metadata
		|-- *Worker.ts -- queues and helper classes to convert video / photo, parse a directory
	|-- routers -- contains the declarations of the HTTP Api endpoints
	|-- index.ts -- here starts the Server up (callst server.ts)
	|-- server.ts -- this is HTTP server startup code
	|-- ProjectPath.ts -- singleton, contains the project related paths
```
## Case-study: Listing a directory

Scenario: Web UI wants to show the `/demoDir` directory, usind SQL database with low reindexing severity.

Client side:
1. Navigating to `http://<domain>/demoDir` 
2. URL changed: [gallery.component.ts]: `onRoute` triggered
3. Calling: [gallery.component.ts]: `galleryService.loadDirectory('/demoDir')`
4. Loding data from local_storage: [gallery.service.ts]: `galleryCacheService.getDirectory('/demoDir')`
5. Make a call to backend if the content changed [gallery.service.ts]: `networkService.getJson<ContentWrapperWithError>('/gallery/content/' + '/testDir', params)`
    * params contains last modification and last scanned date that is know from the local_storage cache

Server side:

6. Requests hits the server in [GalleryRouter.ts]: `protected static addDirectoryList(app: Express)`:
https://github.com/bpatrik/pigallery2/blob/b79d62840c7496b5068d6af73f10d95b9ac48fdd/src/backend/routes/GalleryRouter.ts#L32-L46

7. Authenticating user: [AuthenticationMWs.ts]: `AuthenticationMWs.authenticate`
    * On fail return with error
8. Normalizing `directory` path parameter (in this case `/testDir`): [AuthenticationMWs.ts]: `AuthenticationMWs.normalizePathParam('directory')`
    * Makes sure that path does not go out of the allowed paths (gallery itself)
9. Cheking if the path exists and the User has rights to access it: [AuthenticationMWs.ts]:`AuthenticationMWs.authorisePath('directory', true)`
    * returns 403 if not accessable
10. Injecting gallery version to the HTTP header: [VersionMWs.ts]:`VersionMWs.injectGalleryVersion`
    * gallery version is a hash that represents the current gallery status (latest modified date, number of photos/videos, etc)
11. Getting the content of `/testDir`   [GalleryMWs]: GalleryMWs.listDirectory
    1. If the last modificatoin and scan date of `/testDir` equals with what the client have sent, returning empty result to the client (skipping the rest)
    2. If last modification date is different from what the client knew, reindexing `/testDir`: `IndexingManager.indexDirectory(relativeDirectoryName)`
        * Scans a directory, asyncronously saves it to DB, while directly retourns with raw results from `DiskManagerWorker.ts`
    3. If Last scan heppened a while ago, reindex it asyncronously and return data from DB
12. Attaching Thumbnails data to the photos/videos: [ThumbnailGeneratorMWs]: `ThumbnailGeneratorMWs.addThumbnailInformation`
    * Checks if a photo already has a generated thumbnail image 
13. Removes empty properties and circular dependencies: [GalleryMWs.ts]: `GalleryMWs.cleanUpGalleryResults`
14. Rending http body and ending HTTP call: [RenderingMWs.ts]: `RenderingMWs.renderResult`

Client side:

15. Setting `content` BehaviorSubject (rxjs) with the `ContentWrapperWithError` from the server.
16. Rendering gallery: UI is data binded to the `galleryService.content` [gallery.component.html]
   
## Running the tests locally
You can run tests in various ways. If you use VS Code, the built-in test explorer is a good way to visualize and run the tests. You can also run tests from the command line.

`npm run test-backend` compiles and runs backend tests. Its Mocha root hook closes
shared managers and database connections at the end. Keep
`--require ./test/root-hooks.cjs` when running with `--no-config`.
`npm run test-backend-coverage` also collects V8 coverage with c8;
`npm run coverage` regenerates `coverage/lcov.info` from that data.
Coverage maps back to backend/common TypeScript sources and includes untested files.

`npm run test-frontend` runs the frontend unit test suite via `@angular/build:unit-test`
using Vitest and JSDOM. It runs headlessly without requiring a Chromium/Brave
installation or an X11/Xvfb display. You can narrow tests by path pattern, for example:
`npm run test-frontend -- --include='src/frontend/app/ui/timeline/**/*.spec.ts'`.

- Run tooling, frontend, and backend tests with backend coverage:

  `npm test`
- Run backend tests only (compiles TypeScript first):

  `npm run test-backend`
- Run a specific backend suite:

  `npm run test-backend -- --grep 'Settings middleware'`

Focused coverage suites are grouped by behavior: sharing ownership and updates
(`SharingMWs management`), user session refreshes (`UserMWs session updates`),
admin job and extension endpoints (`AdminMWs`, `ExtensionMWs`), file processing
jobs (`FileJob processing loop`), and GPX compression (`GPXProcessing`). For
browser-level share login feedback, run the `share.cy.ts` Cypress spec against
the E2E server. These examples cover important middleware and processing paths;
they do not represent exhaustive frontend coverage. Backend c8 coverage does
not instrument frontend or Cypress code.

Run backend suites serially: they share configuration, database fixtures, and
application managers.

### MySQL / MariaDB tests

The MySQL/MariaDB tests use the `mysql2` driver and require a running database (MySQL 8.0+ and MariaDB 10.6+ are supported).
The cleanup was validated against MariaDB 11.4. For a local test container:

```bash
docker run --name pigallery_test -e MARIADB_ROOT_PASSWORD=password -p3306:3306 -d mariadb:11.4
```

Wait until the database is ready, then run `npm run test-backend`. Inspect
`test/setup-local.js` first: its connection settings override `MYSQL_*`
environment variables. Tests drop and recreate **`pigallery2_test`**; use a
dedicated test database server. Remove a leftover `test/tmp/config.json` before
another run if it still selects the MySQL engine.

For SQLite-only tests, use `TEST_MYSQL=false npm run test-backend`.

Once finished, stop the container:

```bash
docker stop pigallery_test
```

Optionally remove the stopped test container with `docker rm pigallery_test`.

### OpenID Connect (OIDC) tests

PiGallery includes automated unit/router tests and a local development IdP setup:

1. **Automated unit and router tests**:
   Runs 19 automated tests covering discovery, PKCE parameters, login redirect, callback code exchange, claims mapping, domain allowlists, and user auto-provisioning using an in-process mock server:
   ```bash
   npm run test-backend -- --grep OIDC
   ```

2. **Interactive testing with a local Dex container**:
   To test the complete browser login flow against a real OpenID Connect provider without external cloud dependencies:
   - Prepare local `test/dex.yaml` (ignored by `.gitignore` to avoid secret scanner alerts) from `test/dex.sample.yaml`:
     ```bash
     node -e "
     const fs = require('fs');
     const bcrypt = require('bcrypt');
     const hash = bcrypt.hashSync('password', 10);
     const tpl = fs.readFileSync('test/dex.sample.yaml', 'utf8');
     fs.writeFileSync('test/dex.yaml', tpl.replace(/<CLIENT_SECRET>/g, 'dev-secret-123').replace(/<BCRYPT_HASH>/g, hash));
     console.log('Created test/dex.yaml');
     "
     ```
   - Start the Dex container:
     ```bash
     podman run --name pigallery-dex -d --rm -p 5556:5556 \
       -v ./test/dex.yaml:/etc/dex/config.docker.yaml:ro \
       ghcr.io/dexidp/dex:latest
     ```
   - Start the PiGallery server with dev OIDC settings:
     ```bash
     npm start -- \
       --Server-port=8081 \
       --Users-oidc-enabled=true \
       --Users-oidc-displayName="Dex Dev" \
       --Users-oidc-issuerUrl="http://localhost:5556/dex" \
       --Users-oidc-clientId="pigallery-dev" \
       --Users-oidc-clientSecret="dev-secret-123" \
       --Users-oidc-redirectUri="http://localhost:8081/pgapi/auth/oidc/callback" \
       --Users-oidc-autoCreateUser=true
     ```
   - Open `http://localhost:8081/`, click "Login with Dex Dev", and log in with `admin@example.com` / `password`.
   - When finished, stop the container:
     ```bash
     podman stop pigallery-dex
     ```

### End-to-End (E2E) tests with Cypress

PiGallery uses Cypress for automated browser end-to-end testing against an isolated backend instance:

1. **Start the test backend**:
   The standard E2E test backend runs on port **8090** with rate limiting disabled and isolated temporary data:
   ```bash
   npm run start-e2e-server
   ```
2. **Run Cypress tests**:
   In another terminal:
   ```bash
   # Run all Cypress E2E specs headlessly
   npm run cypress:run

   # Or run a specific test spec:
   npx cypress run --spec test/cypress/e2e/login.cy.ts

   # Or open the interactive Cypress Test Runner:
   npm run cypress:open
   ```
   *Note: If you are testing against a server running on another port (such as 8081), pass `CYPRESS_baseUrl=http://localhost:8081`.*
