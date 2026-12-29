import next from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import { base } from './base.js';

/** Lint rules for React packages and the Next.js app. */
export function react(tsconfigRootDir) {
  return [
    ...base(tsconfigRootDir),
    reactHooks.configs.flat.recommended,
    { languageOptions: { globals: globals.browser } },
  ];
}

export function nextApp(tsconfigRootDir) {
  return [...react(tsconfigRootDir), next.configs['core-web-vitals']];
}
