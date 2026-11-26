// Bundles every Lambda handler into dist/<name>.js with esbuild.
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });

await build({
  entryPoints: {
    graphql: 'src/handlers/graphql.ts',
    wsConnect: 'src/handlers/wsConnect.ts',
    wsDisconnect: 'src/handlers/wsDisconnect.ts',
    wsMessage: 'src/handlers/wsMessage.ts',
    migrate: 'src/handlers/migrate.ts',
  },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  minify: true,
  sourcemap: true,
  legalComments: 'none',
  // Optional pg back-ends that are never used on Lambda.
  external: ['pg-native', 'pg-cloudflare', 'cloudflare:sockets'],
  logLevel: 'info',
});
