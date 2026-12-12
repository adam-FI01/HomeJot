import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __HOMEJOT_VERSION__: JSON.stringify('test') },
  test: { testTimeout: 15000 },
});
