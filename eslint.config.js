import { base } from '@ims/config/eslint/base';

// Lints the scripts in infra/. Every app and package has its own file.
export default base(import.meta.dirname);
