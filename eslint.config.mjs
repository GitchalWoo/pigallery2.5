// @ts-check
import {builtinModules} from 'node:module';
import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import angular from "angular-eslint";
import chaiFriendly from 'eslint-plugin-chai-friendly';

export default tseslint.config(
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
      // the fork keeps constructor injection (AGENTS.md: no migration to inject()/signals)
      "@angular-eslint/prefer-inject": "off",
      // the fork keeps ChangeDetectionStrategy.Eager for async RxJS, media and router updates (AGENTS.md)
      "@angular-eslint/prefer-on-push-component-change-detection": "off",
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
      '@typescript-eslint/no-restricted-imports': ['error', {
        paths: builtinModules
          .filter(name => !name.startsWith('_') && !name.startsWith('node:'))
          .map(name => ({name, message: `Import it as 'node:${name}'.`})),
      }],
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
    files: ["src/**/*.ts"],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ["src/**/*.spec.ts", "test/**/*.ts"],
    rules: {
      // Partial fixtures and mocks follow the upstream test exception.
      '@typescript-eslint/no-explicit-any': 'off',
      // mocks stub methods with empty bodies and mirror the getters of the services they replace
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/class-literal-property-style': 'off',
    },
  },
);
