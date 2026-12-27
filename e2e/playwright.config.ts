import { defineConfig, devices } from '@playwright/test';
import { target } from './lib/target.ts';

export default defineConfig({
  testDir: './tests',
  // jeden serwer i jedna atrapa na cały przebieg
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  globalSetup: './lib/global-setup.ts',
  globalTeardown: './lib/global-teardown.ts',
  use: {
    ...devices['Pixel 7'],
    baseURL: target.baseUrl,
    locale: 'pl-PL',
    screenshot: 'only-on-failure',
    // bez klatek ekranu w śladzie: przy seriach ~100 gestów ich zapis na dysk sieciowy wieszał zamykanie przeglądarki
    trace: { mode: 'retain-on-failure', screenshots: false },
  },
});
