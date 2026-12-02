// TEMPORARY audit-only config (untracked, delete after the audit).
// This VM can only reach the internet via its egress proxy; Chromium cannot
// use it directly, so tests run through a local CONNECT relay on 127.0.0.1:18080
// (see /tmp/relay.mjs) and ignore the proxy's MITM certificate, as the repo's
// own LUXORA_IGNORE_HTTPS_ERRORS flag allows. No tracked file is modified.
import { defineConfig } from '@playwright/test';
import base from './playwright.config';

export default defineConfig(base, {
  workers: 2,
  retries: 0,
  reporter: [['list']],
  use: {
    headless: true,
    proxy: { server: 'http://127.0.0.1:18080' },
    ignoreHTTPSErrors: true,
  },
});
