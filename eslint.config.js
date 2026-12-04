import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: [
      'dist/**/*',
      'node_modules/**/*',
      'src/**/*',
      'worker/**/*',
      'tests/**/*',
      'server.ts',
      'vite.config.ts',
      'eslint.config.js',
    ],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
