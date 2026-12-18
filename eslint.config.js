import js from '@eslint/js'
import globals from 'globals'

export default [
  { ignores: ['dist/**', 'dist-server/**', '.pnpm-store/**', 'coverage/**', '.data/**'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        __FILEUPRA_CLIENT_RELEASE__: 'readonly',
        __FILEUPRA_OCR_DIR__: 'readonly',
      },
    },
  },
  {
    files: ['*.{js,cjs,mjs}', '{scripts,server,test}/**/*.{js,cjs,mjs}'],
    languageOptions: { globals: globals.node },
  },
  // These callbacks run in the page or service worker, even though their host files use Node.
  {
    files: ['scripts/browser-smoke.mjs', 'scripts/test-schedule-image.mjs'],
    languageOptions: { globals: { document: 'readonly', caches: 'readonly' } },
  },
  {
    files: ['vite.config.js'],
    languageOptions: { globals: { self: 'readonly' } },
  },
]
