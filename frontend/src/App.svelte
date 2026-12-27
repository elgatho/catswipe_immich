<script lang="ts">
  import { onMount } from 'svelte';
  import { i18n, t } from './i18n/index.svelte';
  import Avatar from './modules/accounts/Avatar.svelte';
  import DeckHost from './modules/accounts/DeckHost.svelte';
  import LoginForm from './modules/accounts/LoginForm.svelte';
  import MenuSheet from './modules/accounts/MenuSheet.svelte';
  import { session } from './modules/accounts/session.svelte';
  import Icon from './modules/ui/Icon.svelte';
  import LanguageSwitch from './modules/ui/LanguageSwitch.svelte';
  import Logo from './modules/ui/Logo.svelte';
  import StateScreen from './modules/ui/StateScreen.svelte';
  import NoticeArea, { type Banner } from './modules/ui/NoticeArea.svelte';
  import ToastHost from './modules/ui/ToastHost.svelte';
  import { blockRepeat } from './modules/ui/keyrepeat';
  import { notices } from './modules/ui/notice.svelte';
  import { applyUpdate, pwa, registerServiceWorker } from './modules/ui/pwa.svelte';

  let menu = $state(false);
  // menu otwarte w chwili zniknięcia ostatniego konta nie może wrócić po następnym logowaniu
  $effect(() => {
    if (!session.active) menu = false;
  });

  const account = $derived(session.active);
  const stats = $derived(session.stats);
  const immichDown = $derived(session.health !== null && !session.health.immich);
  const mixed = $derived(session.mixed);
  /** w trybie na przemian wygasłe konto wypada z talii – trzeba o tym powiedzieć */
  const dropped = $derived(mixed ? session.accounts.find((a) => a.status === 'expired') : undefined);
  /** komunikaty tylko kont z talii – pozostałe czekają na przełączenie */
  const shown = $derived(notices.items.filter((n) => session.deckAccounts.some((a) => a.id === n.accountId)));
  const title = $derived(session.deckAccounts.map((a) => a.name).join(', '));
  const expiredNotes = $derived.by(() => {
    if (!account) return [];
    const lost = session.unsaved[account.id];
    return [
      ...(lost?.length ? [t('app.expiredLost', { name: lost.slice(-2).join(', '), count: lost.length })] : []),
      t('app.expiredPending'),
    ];
  });
  const pending = $derived(
    account && session.overdue > 0
      ? t(session.overdue === 1 ? 'app.pendingOne' : 'app.pending', { count: session.overdue })
      : undefined,
  );
  /** jeden baner: najważniejszy stan, a pod nim (jeśli są) zaległe usunięcia */
  const banner = $derived.by((): Banner | null => {
    const state = !account ? null
      : !session.online
        ? { icon: 'wifiOff' as const, text: t('app.offlineBanner') }
        : immichDown && !session.immichDownAtStart
          ? {
              icon: 'server' as const,
              text: t('app.immichBanner'),
              action: { label: t('app.retry'), run: () => void session.checkHealth() },
            }
          : session.health?.immich && !session.health.trash
            ? { icon: 'trash' as const, text: t('app.trashBanner') }
            : null;
    if (state) return { ...state, sub: pending };
    if (dropped) {
      const { id, name } = dropped;
      return {
        icon: 'server',
        text: t('app.expiredBanner', { name }),
        action: { label: t('app.signIn'), run: () => session.relogin(id) },
        sub: pending,
      };
    }
    if (pending) return { icon: 'server', text: pending };
    return pwa.updateReady
      ? { icon: 'reset', text: t('app.updateReady'), action: { label: t('app.refresh'), run: applyUpdate } }
      : null;
  });
  $effect(() => {
    document.documentElement.lang = i18n.locale;
  });

  onMount(() => {
    // samo przeładowanie po aktualizacji tylko, zanim pokazała się talia
    void registerServiceWorker(() => !session.stats);
    void session.boot();
  });

  async function signIn(email: string, password: string) {
    await session.login(email, password);
  }

  const primary = 'h-12 w-full rounded-xl bg-accent font-semibold text-bg hover:brightness-110 active:scale-[.98]';
</script>

<!-- wróciliśmy do aplikacji: kosz albo Immich mogły w tym czasie się zmienić -->
<svelte:document onvisibilitychange={() => document.visibilityState === 'visible' && session.phase === 'ready' && (void session.checkHealth(), void session.recheck())} />

<svelte:window
  onkeydowncapture={blockRepeat}
  ononline={() => session.setOnline(true)}
  onoffline={() => session.setOnline(false)}
/>

<div class="shell flex h-dvh flex-col">
  {#if session.phase !== 'loading' && !account}
    <NoticeArea {banner} notices={[]} />
    <ToastHost />
  {/if}
  {#if session.phase === 'loading'}
    <div class="m-auto flex flex-col items-center gap-5" role="status">
      <span class="animate-pulse"><Logo size={88} /></span>
      <span class="text-sm text-muted">{t('app.loading')}</span>
    </div>
  {:else if session.phase === 'error'}
    <main class="min-h-0 flex-1">
      <StateScreen
        icon={session.online ? 'server' : 'wifiOff'}
        title={t(session.online ? 'app.serverTitle' : 'app.offlineTitle')}
        text={t(session.online ? 'app.serverText' : 'app.offlineText')}
      >
        <button class={primary} onclick={() => session.boot()}>{t('app.retry')}</button>
      </StateScreen>
    </main>
  {:else if !account}
    <main class="welcome relative min-h-0 flex-1 overflow-y-auto">
      <div class="flex justify-end px-4 pt-3 lg:absolute lg:top-0 lg:right-0 wide-short:absolute wide-short:top-0 wide-short:left-0 wide-short:pt-2"><LanguageSwitch /></div>
      <div class="mx-auto grid w-full max-w-sm gap-6 px-5 pt-2 pb-8 lg:max-w-4xl lg:grid-cols-2 lg:min-h-full lg:content-start lg:items-start lg:gap-16 lg:pt-[max(4.75rem,calc(50dvh-18rem))] short:gap-3 short:pt-2 short:pb-3 wide-short:min-h-full wide-short:max-w-3xl wide-short:grid-cols-2 wide-short:items-center wide-short:py-2">
        <div class="flex flex-col items-center text-center lg:items-start lg:text-left">
          <span class="[@media(max-height:700px)]:hidden"><Logo size={80} /></span>
          <h1 class="mt-4 text-3xl font-extrabold tracking-tight text-balance lg:text-5xl short:mt-0 short:text-2xl">{t('app.welcomeTitle')}</h1>
          <p class="mt-2 text-pretty text-muted lg:text-lg short:mt-1 short:text-sm">{t('app.welcomeText')}</p>
          <!-- zawsze jedna linia: litery maleją razem z szerokością kolumny -->
          <div class="hints mt-4 w-full short:mt-2">
            <ul class="chips flex justify-center font-medium whitespace-nowrap lg:justify-start">
              <li class="flex items-center rounded-full border border-trash/40 bg-trash/10">
                <span class="text-trash"><Icon name="left" size={16} /></span>{t('app.hintLeft')}
              </li>
              <li class="flex items-center rounded-full border border-keep/40 bg-keep/10">
                {t('app.hintRight')}<span class="text-keep"><Icon name="right" size={16} /></span>
              </li>
            </ul>
          </div>
        </div>
        <div>
          {#if immichDown}
            <p class="mb-3 flex gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm" role="status">
              <span class="text-warn"><Icon name="server" size={18} /></span>{t('app.immichBanner')}
            </p>
          {/if}
          <div class="rounded-card border border-line bg-surface p-5 short:p-4">
            <LoginForm onlogin={signIn} />
          </div>
          <p class="mt-3 px-2 text-center text-sm text-muted short:mt-2 wide-short:text-xs">{t('app.privacy')}</p>
        </div>
      </div>
    </main>
  {:else}
    <header class="relative z-10 shrink-0 border-b border-line/70">
      <!-- te same boczne odstępy co `.deck`, żeby przycisk konta kończył się równo z kartą -->
      <div class="flex h-15 w-full items-center gap-3 px-[max(0.75rem,calc((100%-58.5rem)/2))]">
        <Logo />
        <!-- nazwa aplikacji się nie kurczy – skraca się tylko nazwa konta -->
        <div class="shrink-0">
          <h1 class="leading-tight font-bold whitespace-nowrap">Catswipe</h1>
          {#if stats && stats.total > 0}
            <p class="truncate text-xs text-muted tabular-nums">
              {t('app.progressShort', {
                reviewed: stats.reviewed.toLocaleString(i18n.locale),
                total: stats.total.toLocaleString(i18n.locale),
              })}
            </p>
          {/if}
        </div>
        <button
          class="ml-auto flex h-11 min-w-11 items-center gap-2 rounded-full border border-control bg-surface py-1 pr-2.5 pl-1 hover:bg-surface-2"
          aria-label={mixed ? t('app.menuMix', { name: title }) : t('app.menu', { name: account.name })}
          aria-haspopup="dialog"
          onclick={() => (menu = true)}
        >
          {#if mixed}
            <span class="flex -space-x-3">
              {#each session.deckAccounts.slice(0, 3) as a (a.id)}<Avatar account={a} size={34} />{/each}
            </span>
          {:else}
            <Avatar {account} size={34} />
          {/if}
          <!-- na wąskim ekranie tryb na przemian pokazują same awatary; napis by się ucinał -->
          <span class="min-w-0 truncate text-sm font-semibold {mixed ? 'max-[479px]:hidden' : 'max-w-24 max-[359px]:hidden min-[400px]:max-w-32 sm:max-w-48'}">{mixed ? t('app.mixShort') : account.name}</span>
          <span class="text-muted"><Icon name="chevron" size={16} /></span>
        </button>
      </div>
      {#if stats && stats.total > 0}
        <div class="absolute -bottom-px left-0 h-0.5 bg-accent transition-[width] duration-500" style="width:{(stats.reviewed / stats.total) * 100}%"></div>
      {/if}
    </header>

    <NoticeArea {banner} notices={shown} />
    <ToastHost />

    <main class="flex min-h-0 flex-1 flex-col">
      {#if !mixed && account.status === 'expired'}
        {#key account.id}
          <StateScreen icon="alert" title={t('app.expiredTitle')} text={t('app.expiredText', { name: account.name })} notes={expiredNotes}>
            <LoginForm initialEmail={account.email} onlogin={signIn} />
          </StateScreen>
        {/key}
      {:else if session.immichDownAtStart}
        <StateScreen icon="server" title={t('app.immichTitle')} text={t('app.immichText')}>
          <button class={primary} onclick={() => session.checkHealth()}>{t('app.retry')}</button>
        </StateScreen>
      {:else}
        {#key `${session.deckAccounts.map((a) => a.id).join()}:${session.generation}:${session.filters.videos}:${session.filters.favorites}`}
          <DeckHost accounts={session.deckAccounts} />
        {/key}
      {/if}
    </main>

    {#if menu}
      <MenuSheet onclose={() => (menu = false)} />
    {/if}
  {/if}
</div>

<style>
  .hints { container-type: inline-size; }
  .chips { gap: 0.5em; font-size: min(0.875rem, 4cqi); }
  .chips li { gap: 0.3em; padding: 0.45em 0.6em; }
  .chips :global(svg) { width: 1.15em; height: 1.15em; }
  .shell {
    /* karta wylatująca poza ekran nie może go przewijać */
    overflow: clip;
    padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  }
  .welcome { background: radial-gradient(80% 50% at 50% 0%, rgb(139 156 255 / 0.16), transparent 70%); }
</style>
