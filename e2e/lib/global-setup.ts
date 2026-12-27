import { setup, teardown } from './target.ts';

export default async function globalSetup() {
  try {
    await setup();
  } catch (e) {
    await teardown().catch(() => {});
    throw e;
  }
}
