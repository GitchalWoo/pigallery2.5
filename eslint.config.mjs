// @ts-check
import {builtinModules} from 'node:module';
import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import angular from "angular-eslint";
import chaiFriendly from 'eslint-plugin-chai-friendly';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments/configs';

// `import fs from 'fs'` should name the Node builtin explicitly
const nodeBuiltinImports = builtinModules
  .filter(name => !name.startsWith('_') && !name.startsWith('node:'))
  .map(name => ({name, message: `Import it as 'node:${name}'.`}));

const sqlLowerSelectors = [
  {
    selector: 'Literal[value=/\\bLOWER\\s*\\(/i]',
    message: 'SQLite LOWER() is ASCII-only. Use SearchManager.like()/fold() or JavaScript Unicode folding instead.',
  },
  {
    selector: 'TemplateElement[value.raw=/\\bLOWER\\s*\\(/i]',
    message: 'SQLite LOWER() is ASCII-only. Use SearchManager.like()/fold() or JavaScript Unicode folding instead.',
  },
];

const bearerAuthSelectors = [
  {
    selector: 'MemberExpression[object.property.name="headers"][property.name=/^authorization$/i]',
    message: 'Use BearerAuth.hasBearerHeader() / BearerAuth.extractBearerSecret() instead of reading headers.authorization directly.',
  },
  {
    selector: 'MemberExpression[object.property.name="headers"][property.value=/^authorization$/i]',
    message: 'Use BearerAuth.hasBearerHeader() / BearerAuth.extractBearerSecret() instead of reading headers["authorization"] directly.',
  },
  {
    selector: 'MemberExpression[object.name="headers"][property.name=/^authorization$/i]',
    message: 'Use BearerAuth.hasBearerHeader() / BearerAuth.extractBearerSecret() instead of reading headers.authorization directly.',
  },
  {
    selector: 'MemberExpression[object.name="headers"][property.value=/^authorization$/i]',
    message: 'Use BearerAuth.hasBearerHeader() / BearerAuth.extractBearerSecret() instead of reading headers["authorization"] directly.',
  },
  {
    selector: 'Literal[regex.pattern=/bearer/i]',
    message: 'Use BearerAuth.hasBearerHeader() / BearerAuth.extractBearerSecret() instead of duplicating Bearer regexes.',
  },
];

const configSafetySelectors = [
  {
    selector: 'CallExpression[callee.object.name="ExtensionConfigWrapper"][callee.property.name="originalSync"]',
    message: 'ExtensionConfigWrapper.originalSync() is for startup Config initialization only; use original(), withStrictConfig(), or withStrictPair().',
  },
  {
    selector: 'CallExpression[callee.object.name="Config"][callee.property.name=/^(save|saveSync|load|loadSync)$/]',
    message: 'Do not load or save global Config directly; use ExtensionConfigWrapper.withStrictPair() / withStrictConfig() so config.json is validated and serialized.',
  },
  {
    selector: 'CallExpression[callee.object.name=/^(Config|original|transformer)$/][callee.property.name="clone"]',
    message: 'Do not call typeconfig .clone() on PrivateConfigClass (it overflows on typed extension configs); use ExtensionConfigWrapper.withStrictPair().',
  },
];

const extensionConfigWrapperSelectors = [
  {
    selector: 'NewExpression[callee.name="Error"][arguments.length>1]',
    message: 'Do not attach raw error causes in ExtensionConfigWrapper; Node util.inspect logs [cause] and can expose config secrets or paths.',
  },
];

const outboundFetchSelectors = [
  {
    selector: 'CallExpression[callee.name="fetch"][arguments.length<2]',
    message: 'Outbound fetch() calls must pass an options object with an AbortSignal (signal) for timeouts.',
  },
  {
    selector: 'CallExpression[callee.name="fetch"][arguments.length>=2] > ObjectExpression.arguments:nth-child(2):not(:has(Property[key.name="signal"]))',
    message: 'Outbound fetch() options must include a `signal` property for request/idle timeouts.',
  },
];

export default tseslint.config(
  {
    // a check may be switched off only with a reason, for one rule, and only while it still reports something
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
  },
  {
    files: ["src/**/*.ts", "src/**/*.html", "test/**/*.ts"],
    extends: [eslintComments.recommended],
    rules: {
      '@eslint-community/eslint-comments/require-description': 'error',
      '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
      // a file-wide disable at the top of a file is fine, with its reason
      '@eslint-community/eslint-comments/disable-enable-pair': ['error', {allowWholeFile: true}],
    },
  },
  {
    files: ["src/frontend/**/*.ts"],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommended,
      ...tseslint.configs.stylistic,
      ...angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    rules: {
      "@angular-eslint/directive-selector": [
        "error",
        {
          type: "attribute",
          prefix: "app",
          style: "camelCase",
        },
      ],
      "@angular-eslint/component-selector": [
        "error",
        {
          type: "element",
          prefix: "app",
          style: "kebab-case",
        },
      ],
      // the fork keeps constructor injection (AGENTS.md: no migration to inject())
      "@angular-eslint/prefer-inject": "off",
      // the fork keeps ChangeDetectionStrategy.Eager in every area (Fork-Packs S4a decisions)
      "@angular-eslint/prefer-on-push-component-change-detection": "off",
      // zoneless (S4b): component state and APIs are signals, so the decorators cannot come back
      "@angular-eslint/prefer-signals": "error",
      "@angular-eslint/prefer-output-emitter-ref": "error",
      "@angular-eslint/prefer-signal-model": "error",
      "@angular-eslint/prefer-output-readonly": "error",
    },
  },
  {
    files: ["src/frontend/**/*.html"],
    extends: [
      ...angular.configs.templateRecommended,
      ...angular.configs.templateAccessibility,
    ],
    rules: {
      // `x == null` is the usual check for null and undefined
      "@angular-eslint/template/eqeqeq": ["error", {allowNullOrUndefined: true}],
      // a button without a type submits its form: the Enter key in any field of the form clicks the first one
      "@angular-eslint/template/button-has-type": "error",
      // block control flow (@if, @for) and class/style bindings instead of *ngIf, *ngFor, ngClass and ngStyle
      "@angular-eslint/template/prefer-control-flow": "error",
      "@angular-eslint/template/prefer-class-binding": "error",
      "@angular-eslint/template/prefer-style-binding": "error",
    },
  },
  {
    files: ["src/common/**/*.ts", "src/backend/**/*.ts"],
    ignores: ["**/*.spec.ts"],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommendedTypeChecked,
      ...tseslint.configs.stylistic,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/prefer-for-of': 'off',
      // the jobs override abstract getters (Name, Supported, ...); fields would change when they are set
      '@typescript-eslint/class-literal-property-style': 'off',
      // ErrorDTO is the app's error: thrown or passed to next(), RenderingMWs sends it to the client
      '@typescript-eslint/only-throw-error': ['error', {
        allow: [{from: 'file', name: 'ErrorDTO', path: 'src/common/entities/Error.ts'}],
      }],
      // overrides of async hooks (Job.init, FileJob.filter*, Messenger.sendMedia, ...) stay async without awaiting anything
      '@typescript-eslint/require-await': 'off',
    }
  },
  {
    // routers list the static middlewares of the *MWs classes, which don't use `this`
    files: ["src/backend/routes/**/*.ts", "src/backend/model/extension/ExpressRouterWrapper.ts"],
    rules: {
      '@typescript-eslint/unbound-method': 'off',
    }
  },
  {
    files: ["test/**/*.ts"],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommended,
      ...tseslint.configs.stylistic,
    ],
    plugins: {
      'chai-friendly': chaiFriendly
    },
    rules: {
      // turn off the strict TS version
      '@typescript-eslint/no-unused-expressions': 'off',
      // and enable the chai-friendly version
      'chai-friendly/no-unused-expressions': 'error'
    }
  },
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', {paths: nodeBuiltinImports}],
      // CommonJS backend: native modules are loaded lazily, extensions and fixtures from runtime paths
      '@typescript-eslint/no-require-imports': 'off',
      // `_` marks an intentionally unused name, and `const {a, ...rest} = x` may drop `a`.
      // Last, so the presets above don't reset the options.
      "@typescript-eslint/no-unused-vars": ["error", {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^_",
        destructuredArrayIgnorePattern: "^_",
        ignoreRestSiblings: true,
      }],
    },
  },
  {
    files: ["src/frontend/**/*.ts"],
    rules: {
      // the browser bundle must not pull in backend code or the config loader
      // (PrivateConfig/WebConfig are fine: the settings pages use them with typeconfig/web)
      '@typescript-eslint/no-restricted-imports': ['error', {
        paths: [
          ...nodeBuiltinImports,
          {name: 'typeconfig/node', message: 'Node-only config loading; the frontend uses typeconfig/common or typeconfig/web.'},
        ],
        patterns: [
          {regex: '(^|/)backend(/|$)', message: 'Frontend code must not import backend code.'},
          {regex: '(^|/)common/config/private/Config$', message: 'This loads the server config; import the public Config instead.'},
        ],
      }],
    },
  },
  {
    files: ["src/frontend/**/*.ts"],
    ignores: [
      "src/frontend/app/model/clipboard.service.ts",
      "src/frontend/app/model/clipboard.service.spec.ts",
    ],
    rules: {
      'no-restricted-properties': ['error', {
        object: 'navigator',
        property: 'clipboard',
        message: 'Use ClipboardService.copy() for plain-HTTP fallback.',
      }],
    },
  },
  {
    files: ["src/backend/**/*.ts", "src/common/**/*.ts"],
    ignores: [
      "**/*.spec.ts",
      "src/backend/model/fileaccess/ExifrReader.ts",
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', {
        paths: [
          ...nodeBuiltinImports,
          {name: 'exifr', message: 'Use ExifrReader instead of importing exifr directly (guarantees FileHandle cleanup and Node 26 stat compatibility).'},
        ],
      }],
    },
  },
  // Flat config replaces (does not merge) `no-restricted-syntax` in later matching blocks.
  // Keep backend `no-restricted-syntax` blocks mutually exclusive via `ignores` and spread every
  // shared selector array so no check is silently dropped.
  {
    files: ["src/backend/middlewares/user/BearerAuth.ts"],
    rules: {
      'no-restricted-syntax': ['error', ...sqlLowerSelectors, ...configSafetySelectors, ...outboundFetchSelectors],
    },
  },
  {
    files: ["src/backend/model/extension/ExtensionConfigWrapper.ts"],
    rules: {
      'no-restricted-syntax': ['error', ...sqlLowerSelectors, ...bearerAuthSelectors, ...outboundFetchSelectors, ...extensionConfigWrapperSelectors],
    },
  },
  {
    files: ["src/backend/middlewares/CSRFProtection.ts"],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...sqlLowerSelectors,
        ...bearerAuthSelectors,
        ...configSafetySelectors,
        ...outboundFetchSelectors,
        {
          selector: 'Literal[value=/^\\/(pgapi|api|user|token|auth)\\b/i]',
          message: 'Do not hardcode endpoint paths in CSRFProtection.ts; enforce auth/CSRF boundaries in routers and middlewares.',
        },
        {
          selector: 'MemberExpression[property.name="apiPath"]',
          message: 'Do not match endpoint paths in CSRFProtection.ts; enforce auth/CSRF boundaries in routers and middlewares.',
        },
      ],
    },
  },
  {
    files: ["src/backend/**/*.ts"],
    ignores: [
      "**/*.spec.ts",
      "src/backend/middlewares/user/BearerAuth.ts",
      "src/backend/model/extension/ExtensionConfigWrapper.ts",
      "src/backend/middlewares/CSRFProtection.ts",
    ],
    rules: {
      'no-restricted-syntax': ['error', ...sqlLowerSelectors, ...bearerAuthSelectors, ...configSafetySelectors, ...outboundFetchSelectors],
    },
  },
  {
    files: ["src/**/*.ts"],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ["src/**/*.spec.ts", "src/frontend/test-setup.ts", "test/**/*.ts"],
    rules: {
      // Partial fixtures and mocks follow the upstream test exception.
      '@typescript-eslint/no-explicit-any': 'off',
      // mocks stub methods with empty bodies and mirror the getters of the services they replace
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/class-literal-property-style': 'off',
    },
  },
);
