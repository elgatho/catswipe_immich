import { test as base, expect, type BrowserContext } from '@playwright/test';
import { mock } from './mock.ts';

/**
 * Strażnik działający w każdym teście: brak naruszeń CSP i błędów w konsoli, żaden pokazany
 * lub pobrany zasób nie jest cudzy/ukryty, żadne usunięcie nie ma `force`.
 */
export class Guard {
  private csp: string[] = [];
  private errors: string[] = [];
  private allowed: RegExp[] = [];
  private pending: Promise<unknown>[] = [];
  private emails = new Map<string, string>(); // accountId -> email
  private seen = new Map<string, Set<string>>(); // accountId -> assetId

  /** Błędy konsoli wywołane celowo przez test (np. odcięta sieć). */
  allow(...patterns: RegExp[]) {
    this.allowed.push(...patterns);
  }

  private gone = new Set<string>();

  /** Zasoby celowo usunięte z atrapy przez test (nie mają już właściciela). */
  removedByTest(ids: string[]) {
    for (const id of ids) this.gone.add(id);
  }

  private changed = new Set<string>();

  /** Zasoby, którym test zmienił widoczność po rozdaniu kart (były wtedy zwykłymi zdjęciami). */
  changedByTest(ids: string[]) {
    for (const id of ids) this.changed.add(id);
  }

  /** Po ponownym `mock.reset` w trakcie testu stare zasoby już nie istnieją. */
  forget() {
    this.seen.clear();
    this.emails.clear();
  }

  private saw(accountId: string, assetId: string) {
    let set = this.seen.get(accountId);
    if (!set) this.seen.set(accountId, (set = new Set()));
    set.add(assetId);
  }

  async attach(context: BrowserContext) {
    await context.exposeBinding('__cspViolation', (_src, text: string) => void this.csp.push(text));
    await context.addInitScript(() => {
      addEventListener('securitypolicyviolation', (e) => {
        (window as any).__cspViolation(`${e.violatedDirective} ${e.blockedURI} ${e.sourceFile ?? ''}:${e.lineNumber}`);
      });
    });
    context.on('weberror', (e) => this.errors.push(`pageerror: ${e.error().message}`));
    context.on('console', (m) => {
      const text = `${m.text()} ${m.location().url}`;
      if (/content security policy/i.test(text)) this.csp.push(text);
      else if (m.type() === 'error' || m.type() === 'warning') this.errors.push(`console.${m.type()}: ${text}`);
    });
    context.on('request', (r) => {
      const m = r.url().match(/\/api\/accounts\/([^/]+)\/assets\/([^/]+)\//);
      // `?probe` = celowa próba z testu, nie zasób pokazany użytkownikowi
      if (m && !r.url().endsWith('?probe')) this.saw(m[1], m[2]);
    });
    context.on('response', (res) => {
      const { pathname } = new URL(res.url());
      const deck = pathname.match(/^\/api\/accounts\/([^/]+)\/deck$/);
      if (!res.ok() || !(deck || pathname === '/api/accounts')) return;
      this.pending.push(res.json().then((body) => {
        if (deck) for (const c of body.cards) this.saw(deck[1], c.id);
        else for (const a of [body].flat()) this.emails.set(a.id, a.email);
      }, () => {})); // strona zamknięta w trakcie
    });
  }

  async verify() {
    await Promise.all(this.pending);
    expect(this.csp, 'CSP violations').toEqual([]);
    expect(this.errors.filter((e) => !this.allowed.some((p) => p.test(e))), 'console errors').toEqual([]);

    const [{ users, log }, assets] = await Promise.all([mock.state(), mock.assets()]);
    const byId = new Map(assets.map((a) => [a.id, a]));
    for (const [accountId, ids] of this.seen) {
      const user = users.find((u) => u.email === this.emails.get(accountId));
      expect(user, `owner of account ${accountId}`).toBeTruthy();
      const foreign = [...ids].filter((id) => !(this.gone.has(id) && !byId.has(id))).filter((id) => byId.get(id)?.ownerId !== user!.id || (byId.get(id)?.visibility !== 'timeline' && !this.changed.has(id)));
      expect(foreign, `partner/hidden/archived assets shown to ${user!.email}`).toEqual([]);
    }
    for (const call of log) {
      expect(call.path).not.toContain('/trash/empty');
      if (call.method === 'DELETE' && call.path.startsWith('/api/assets')) expect(call.body.force, 'force').toBe(false);
    }
  }
}

export const test = base.extend<{ guard: Guard }>({
  guard: [async ({ context }, use) => {
    await mock.reset();
    const guard = new Guard();
    await guard.attach(context);
    await use(guard);
    await guard.verify();
  }, { auto: true }],
});

export { expect };
