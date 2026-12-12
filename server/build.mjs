// Bundles the server into one file, so the Docker image needs no node_modules.
import { context, build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const watch = process.argv.includes('--watch');

const options = {
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  sourcemap: true,
  legalComments: 'linked',
  define: { __HOMEJOT_VERSION__: JSON.stringify(process.env.HOMEJOT_VERSION || pkg.version) },
  // Some bundled CommonJS dependencies call require(); give the ESM bundle one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
};

if (watch) {
  const { spawn } = await import('node:child_process');
  let child;
  const ctx = await context({
    ...options,
    plugins: [
      {
        name: 'restart',
        setup(b) {
          b.onEnd((result) => {
            if (result.errors.length) return;
            child?.kill();
            child = spawn(process.execPath, ['--enable-source-maps', 'dist/main.js'], { stdio: 'inherit' });
          });
        },
      },
    ],
  });
  await ctx.watch();
} else {
  await build(options);
}
