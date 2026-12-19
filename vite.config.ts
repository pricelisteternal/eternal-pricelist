/// <reference types="vitest" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const envSha = (
  globalThis as { process?: { env?: Record<string, string | undefined> } }
).process?.env?.GITHUB_SHA?.slice(0, 12);

const appBuildVersion =
  envSha || new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);

function eternalDeployVersionPlugin(): Plugin {
  return {
    name: 'eternal-deploy-version',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify(
          {
            version: appBuildVersion,
            builtAt: new Date().toISOString(),
          },
          null,
          2
        ),
      });
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(appBuildVersion),
  },
  plugins: [react(), tailwindcss(), eternalDeployVersionPlugin()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
});
