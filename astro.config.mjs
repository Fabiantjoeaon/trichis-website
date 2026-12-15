import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { resolveWpGraphqlUrl } from './src/lib/wp-env.js';
import tailwind from '@astrojs/tailwind';

function readEnv() {
  const env = { ...process.env };
  try {
    const text = readFileSync(resolve(process.cwd(), '.env'), 'utf8');
    for (const line of text.split('\n')) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      const [, key, raw] = match;
      if (env[key] != null && env[key] !== '') continue;
      env[key] = raw.replace(/^['"]|['"]$/g, '').trim();
    }
  } catch {
    // no .env — Netlify injects vars into process.env
  }
  return env;
}

const env = readEnv();
const graphql = resolveWpGraphqlUrl(env);
// Origin + the folder WordPress lives in (live: https://www.trichis.nl + /wp).
let wpOrigin = 'https://www.trichis.nl';
let wpBasePath = '/wp';
try {
  if (graphql) {
    const u = new URL(graphql);
    wpOrigin = u.origin;
    wpBasePath = u.pathname.replace(/\/graphql\/?$/, '').replace(/\/$/, '');
  }
} catch {
  // keep the live default
}

let r2Origin = 'https://pub-6d1ccefa62e04dcf8d87eb9cf388173b.r2.dev';
try {
  const r2 = env.PUBLIC_R2_PUBLIC_URL || env.R2_PUBLIC_URL;
  if (r2) r2Origin = new URL(r2).origin;
} catch {
  // keep default R2 public host
}

export default defineConfig({
  output: 'static',
  integrations: [
    react(),
    tailwind({
      applyBaseStyles: false,
    }),
  ],
  vite: {
    // GSAP ships as ESM-only; without this Vite's SSR bundler loads it as CJS and throws.
    // three/webgpu must stay bundled for TSL node materials under SSR prerender.
    ssr: {
      noExternal: ['gsap', '@gsap/react', 'three'],
    },
    optimizeDeps: {
      include: ['three', 'three/webgpu', 'three/tsl'],
    },
    // WebGL textures need CORS. Flywheel (and most WP hosts) serve uploads
    // without Access-Control-Allow-Origin, so we fetch them same-origin via
    // this proxy in dev. Production uses the matching Netlify redirect.
    server: {
      proxy: {
        '/wp-uploads': {
          target: wpOrigin,
          changeOrigin: true,
          secure: true,
          rewrite: (path) =>
            path.replace(/^\/wp-uploads/, `${wpBasePath}/wp-content/uploads`),
        },
        '/r2': {
          target: r2Origin,
          changeOrigin: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/r2/, ''),
        },
      },
    },
  },
});
