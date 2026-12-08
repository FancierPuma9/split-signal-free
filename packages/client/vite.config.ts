import react from '@vitejs/plugin-react';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const SERVER = 'localhost:3001';

export default defineConfig({
  plugins: [react(), thirdPartyLicenses()],
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  build: {
    // Geo Picture's map library (~1 MB) is its own chunk, loaded only by that puzzle's Sender.
    chunkSizeWarningLimit: 1200,
  },
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: `ws://${SERVER}`, ws: true },
      '/healthz': `http://${SERVER}`,
      '/api': `http://${SERVER}`,
    },
  },
});

/**
 * Writes third-party-licenses.txt next to the bundle: the license text of every npm package whose
 * code ends up in the client (React, MapLibre and their dependencies). Minifying strips the license
 * comments, and MIT/BSD/ISC ask for the notice to travel with copies of the code.
 */
function thirdPartyLicenses(): Plugin {
  return {
    name: 'split-signal-licenses',
    apply: 'build',
    generateBundle(_, bundle) {
      const roots = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const id of output.moduleIds) {
          const root = packageRoot(id);
          if (root) roots.add(root);
        }
      }
      const entries = [...roots]
        .map((root) => {
          const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
            name: string;
            version: string;
            license?: string;
          };
          const file = readdirSync(root).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
          const text = file ? readFileSync(join(root, file), 'utf8').trim() : '(no license file)';
          return { name: pkg.name, version: pkg.version, license: pkg.license ?? '', text };
        })
        .filter((p) => !p.name.startsWith('@split-signal/'))
        .sort((a, b) => a.name.localeCompare(b.name));
      const body = entries
        .map((p) => `${p.name} ${p.version} (${p.license})\n\n${p.text}`)
        .join(`\n\n${'-'.repeat(72)}\n\n`);
      this.emitFile({
        type: 'asset',
        fileName: 'third-party-licenses.txt',
        source:
          'Split Signal includes the following open-source software in the code it sends to ' +
          `your browser.\n\n${'='.repeat(72)}\n\n${body}\n`,
      });
    },
  };
}

/** The folder of the npm package a module came from, or null for our own code. */
function packageRoot(id: string): string | null {
  // Module ids may use either slash on Windows; compare with forward slashes.
  const clean = id.replace(/^\0/, '').split('?')[0]!.split(sep).join('/');
  const marker = '/node_modules/';
  const at = clean.lastIndexOf(marker);
  if (at < 0) return null;
  const rest = clean.slice(at + marker.length).split('/');
  const name = rest[0]!.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]!;
  const root = clean.slice(0, at + marker.length) + name;
  return existsSync(join(root, 'package.json')) ? root : findUp(dirname(clean));
}

function findUp(dir: string): string | null {
  for (let d = dir; d !== dirname(d); d = dirname(d)) {
    if (existsSync(join(d, 'package.json'))) return d;
  }
  return null;
}
