import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Lint rules for every TypeScript package. Pass import.meta.dirname as the root. */
export function base(tsconfigRootDir) {
  return tseslint.config(
    { ignores: ['dist/**', '.next/**', 'coverage/**', '**/generated/**', 'next-env.d.ts'] },
    js.configs.recommended,
    {
      files: ['**/*.{ts,tsx}'],
      extends: [tseslint.configs.recommendedTypeChecked],
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: {
        '@typescript-eslint/consistent-type-imports': 'off',
        '@typescript-eslint/no-extraneous-class': 'off',
      },
    },
    { languageOptions: { globals: globals.node } },
    {
      // A skipped or focused test looks green without testing anything, so it cannot be merged.
      // Comments cannot switch this off.
      files: ['**/*.test.{ts,tsx}'],
      linterOptions: { noInlineConfig: true },
      rules: {
        'no-restricted-syntax': [
          'error',
          {
            selector: 'MemberExpression[property.name=/^(only|skip|skipIf|runIf|todo)$/]',
            message: 'Tests must not be focused or skipped.',
          },
          {
            selector:
              'CallExpression[callee.name=/^(it|test|describe)$/] > ObjectExpression > Property[key.name=/^(only|skip|todo)$/]',
            message: 'Tests must not be focused or skipped.',
          },
        ],
      },
    },
    prettier,
  );
}
