import { defineConfig } from 'vite';

// Discord Activities Phase 0 probe (docs/design/discord-probe-runbook.md). A throwaway static page,
// built to harness/discord-probe/dist/ and hosted by hand; it is in no package's `files`.
//
// `base: './'` keeps every asset URL relative, so the build works under any URL mapping target
// (a GitHub Pages sub-path, a tunnel) and behind Discord's proxy. The build emits one external
// module script and no inline script, which the Activity CSP (`script-src 'self'`) requires.
export default defineConfig({
  root: 'harness/discord-probe',
  base: './',
  clearScreen: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: { polyfill: false },
  },
  // A tunnel (cloudflared, ngrok) forwards a random public hostname to the local server.
  server: { host: '127.0.0.1', port: 5180, strictPort: true, allowedHosts: true },
  preview: { host: '127.0.0.1', port: 5180, strictPort: true, allowedHosts: true },
});
