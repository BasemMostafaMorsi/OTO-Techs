import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Opt-in only; CI retains the regression configuration unchanged.
export default defineConfig(base, process.env.CI ? {} : {
  retries: 0,
  workers: 2, // Use --workers=1 for shared ERP settings or dependent business data.
  reporter: [
    ['dot'],
    ['allure-playwright', { outputFolder: 'allure-results' }],
    ['./scripts/cleanup-reporter.cjs'],
  ],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
});
