import { defineConfig } from '@playwright/test';
import config from './playwright.config';

export default defineConfig(config, {
  webServer: {
    command: 'node node_modules\\next\\dist\\bin\\next dev --hostname 127.0.0.1 --port 31689',
    url: 'http://127.0.0.1:31689/login',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
