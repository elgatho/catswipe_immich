<!--
  Jedno miejsce na stałe komunikaty: baner stanu i komunikaty o zdjęciach, o ograniczonej wysokości.
  Kolejne komunikaty nie dokładają wierszy – zwijają się do podsumowania z listą w arkuszu.
-->
<script lang="ts" module>
  export interface Banner {
    icon: 'wifiOff' | 'server' | 'trash' | 'reset';
    text: string;
    /** druga linia, np. ile usunięć czeka */
    sub?: string;
    action?: { label: string; run: () => void };
  }
</script>

<script lang="ts">
  import { t } from '../../i18n/index.svelte';
  import Dialog from './Dialog.svelte';
  import Icon from './Icon.svelte';
  import { clearNotice, type Notice } from './notice.svelte';

  let { banner, notices }: { banner: Banner | null; notices: Notice[] } = $props();

  let open = $state(false);
  $effect(() => {
    if (!notices.length) open = false;
  });

  const only = $derived(notices.length === 1 ? notices[0] : null);
  const photos = $derived(notices.reduce((sum, n) => sum + n.count, 0));
  const text = (n: Notice) => t(n.key, { count: n.count, name: n.name ?? '' });
</script>

<div class="notice-area" data-testid="notice-area">
  <div class="slot" role="status">
    {#if banner}
      <div class="banner">
        <p>
          <!-- ikona w tekście: razem są wyśrodkowaną całością, także w dwóch liniach -->
          <span class="clamp"><span class="line"><span class="ico text-warn"><Icon name={banner.icon} size={18} /></span>{banner.text}</span></span>
          {#if banner.sub}<span class="sub">{banner.sub}</span>{/if}
        </p>
        {#if banner.action}
          <button type="button" class="act" aria-label={banner.action.label} onclick={banner.action.run}>
            <span class="wide">{banner.action.label}</span>
            <span class="narrow"><Icon name="reset" size={20} /></span>
          </button>
        {/if}
      </div>
    {/if}
  </div>

  <div class="slot" role="status">
    {#if notices.length}
      <div class="summary">
        <button type="button" class="open" aria-haspopup="dialog" onclick={() => (open = true)}>
          <span class="clamp">{only ? text(only) : t('app.noticesSummary', { count: photos })}</span>
          <span class="more">{t('app.details')}</span>
        </button>
        {#if only}
          <button type="button" class="close" aria-label={t('app.close')} onclick={() => clearNotice(only.tag)}><Icon name="close" size={18} /></button>
        {/if}
      </div>
    {/if}
  </div>
</div>

{#if open}
  <Dialog variant="sheet" title={t('app.noticesTitle')} onclose={() => (open = false)}>
    <ul class="flex flex-col gap-2">
      {#each notices as notice (notice.tag)}
        <li class="flex items-center gap-2 rounded-xl border border-warn/30 bg-surface-2 py-1 pr-1 pl-3 text-sm">
          <p class="min-w-0 flex-1 py-2 wrap-anywhere">{text(notice)}</p>
          <button type="button" class="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:text-ink" aria-label={t('app.dismiss')} onclick={() => clearNotice(notice.tag)}><Icon name="close" size={18} /></button>
        </li>
      {/each}
    </ul>
  </Dialog>
{/if}

<style>
  .notice-area {
    flex: none;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  /* szeroki ekran: baner i komunikaty obok siebie, więc obszar ma jeden wiersz */
  @media (min-width: 640px) {
    .notice-area { flex-direction: row; }
    .slot:not(:empty) { flex: 1 1 0; }
  }
  .slot { min-width: 0; display: flex; flex-direction: column; }
  .banner, .summary {
    flex: 1 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    max-height: 3rem;
    padding: 0 0.5rem 0 0.75rem;
    overflow: hidden;
    border-bottom: 1px solid color-mix(in srgb, var(--color-warn) 30%, transparent);
    font-size: 0.8125rem;
    font-weight: 500;
    line-height: 1.2;
    text-align: center;
  }
  .banner { min-height: 2rem; background: color-mix(in srgb, var(--color-warn) 12%, transparent); }
  .summary { height: 3rem; background: var(--color-surface-2); padding-right: 0.25rem; }
  .line { text-wrap: balance; }
  .ico { display: inline-block; vertical-align: middle; margin-right: 0.35rem; }
  .ico :global(svg) { display: block; }
  p { margin: 0; min-width: 0; }
  .clamp {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  /* dwie linie stanu i druga informacja razem mieszczą się w 3rem */
  .sub { display: block; font-weight: 700; font-size: 0.75rem; line-height: 1.15; }
  p:has(.sub) .clamp { line-height: 1.15; font-size: 0.75rem; }
  .act, .open, .close {
    flex: none;
    min-width: 44px;
    height: 44px;
    border: 0;
    background: none;
    color: var(--color-accent);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
    /* obszar przycina zawartość, więc obwódka fokusu musi być w środku */
    outline-offset: -3px;
  }
  .act { display: grid; place-items: center; padding: 0 0.25rem; }
  .narrow { display: none; }
  /* wąsko, także gdy baner dzieli wiersz z komunikatami: sama ikona */
  @media (max-width: 1023px) {
    .wide { display: none; }
    .narrow { display: block; }
  }
  .open {
    flex: 1 1 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    padding: 0;
    color: var(--color-ink);
    font-weight: 500;
    text-align: center;
  }
  .open .clamp { min-width: 0; }
  .more { flex: none; color: var(--color-accent); font-weight: 700; }
  .close { display: grid; place-items: center; color: var(--color-muted); }
</style>
