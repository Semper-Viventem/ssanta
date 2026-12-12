import { builtinModules } from 'node:module';
import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

const MAX_LINES_PER_FUNCTION = 100;

const SHARED_RESTRICTED_PATHS = [
  ...builtinModules,
  'react',
  'react-dom',
  'fastify',
  'firebase',
  'firebase-admin',
  'google-auth-library',
  'resend',
  'sharp',
  'firebase-admin/storage',
  'i18next',
  'react-i18next',
  '@ssanta/web',
  '@ssanta/backend',
  '@ssanta/firebase-rules',
];

const SHARED_RESTRICTED_PATTERNS = [
  'node:*',
  'firebase/*',
  'firebase-admin/*',
  '**/backend',
  '**/backend/*',
  '**/web',
  '**/web/*',
  '**/firebase',
  '**/firebase/*',
];

const WEB_RESTRICTED_PATHS = [
  'firebase/firestore',
  'firebase/analytics',
  'firebase-admin',
  'google-auth-library',
  'fastify',
  'resend',
  'sharp',
  'firebase-admin/storage',
  '@ssanta/backend',
  '@ssanta/firebase-rules',
];

const WEB_RESTRICTED_PATTERNS = [
  'firebase/firestore/*',
  'firebase/analytics/*',
  'firebase-admin/*',
  '**/backend',
  '**/backend/*',
];

const BACKEND_FORBIDDEN_PATHS = ['@ssanta/web', 'react', 'react-dom'];

const BACKEND_FORBIDDEN_PATTERNS = ['**/web', '**/web/*'];

const BACKEND_CORE_FORBIDDEN_PATHS = [
  ...BACKEND_FORBIDDEN_PATHS,
  'fastify',
  'firebase-admin',
  'google-auth-library',
  'resend',
  'sharp',
  'firebase-admin/storage',
];

const BACKEND_CORE_FORBIDDEN_PATTERNS = [
  ...BACKEND_FORBIDDEN_PATTERNS,
  'firebase-admin/*',
  '**/http',
  '**/http/*',
  '**/adapters',
  '**/adapters/*',
];

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', '**/*.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended.map((config) => ({ ...config, files: ['**/*.{ts,tsx}'] })),
  ...tseslint.configs.recommendedTypeChecked.map((config) => ({
    ...config,
    files: ['**/src/**/*.{ts,tsx}'],
  })),
  {
    files: ['**/src/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      'max-lines-per-function': [
        'error',
        { max: MAX_LINES_PER_FUNCTION, skipBlankLines: false, skipComments: false },
      ],
    },
  },
  {
    files: ['shared/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: SHARED_RESTRICTED_PATHS,
          patterns: SHARED_RESTRICTED_PATTERNS,
        },
      ],
    },
  },
  {
    files: ['web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: WEB_RESTRICTED_PATHS,
          patterns: WEB_RESTRICTED_PATTERNS,
        },
      ],
    },
  },
  {
    files: ['web/src/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: WEB_RESTRICTED_PATHS,
          patterns: [...WEB_RESTRICTED_PATTERNS, '**/adapters', '**/adapters/*'],
        },
      ],
    },
  },
  {
    files: ['backend/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: BACKEND_FORBIDDEN_PATHS,
          patterns: BACKEND_FORBIDDEN_PATTERNS,
        },
      ],
    },
  },
  {
    files: ['backend/src/**/*.{ts,tsx}', 'backend/scripts/**/*.{ts,tsx}'],
    ignores: ['backend/src/adapters/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...BACKEND_FORBIDDEN_PATHS, 'sharp', 'firebase-admin/storage'],
          patterns: BACKEND_FORBIDDEN_PATTERNS,
        },
      ],
    },
  },
  {
    files: ['backend/src/application/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: BACKEND_CORE_FORBIDDEN_PATHS,
          patterns: BACKEND_CORE_FORBIDDEN_PATTERNS,
        },
      ],
    },
  },
  {
    files: ['backend/src/ports/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: BACKEND_CORE_FORBIDDEN_PATHS,
          patterns: [...BACKEND_CORE_FORBIDDEN_PATTERNS, '**/application', '**/application/*'],
        },
      ],
    },
  },
  eslintConfigPrettier,
);
