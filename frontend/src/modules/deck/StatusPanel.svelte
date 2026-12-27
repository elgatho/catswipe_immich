<!-- Koniec zdjęć, błąd i wygasła sesja – w miejscu stosu kart. -->
<script lang="ts">
  import type { DeckStats } from '../../api/types';
  import { i18n, t } from '../../i18n/index.svelte';
  import type { FailureCode } from './controller';
  import { errorText } from './messages';

  let {
    kind,
    error,
    stats,
    filters,
    skipped,
    onRetry,
  }: {
    kind: 'empty' | 'error' | 'expired';
    error: FailureCode | null;
    stats: DeckStats | null;
    filters: { videos: boolean; favorites: boolean };
    skipped: number;
    onRetry: () => void;
  } = $props();

  const num = $derived(new Intl.NumberFormat(i18n.locale === 'pl' ? 'pl-PL' : 'en-GB'));
  /** pusta biblioteka to nie to samo co „wszystko przejrzane” */
  const nothing = $derived(kind === 'empty' && stats?.total === 0 && skipped === 0);
  /** po pominięciu nie wolno twierdzić, że wszystko przejrzane */
  const partial = $derived(kind === 'empty' && skipped > 0);
  // liczba z serwera nie obejmuje rodzajów wyłączonych w menu – podpis musi to mówić
  const totalKey = $derived(
    filters.videos
      ? filters.favorites ? 'deck.total' : 'deck.totalSelection'
      : 'deck.totalPhotos',
  );
  const showFilterHint = $derived(!filters.videos || !filters.favorites);
  const share = $derived(stats && stats.total > 0 ? Math.min(1, stats.reviewed / stats.total) : 0);
</script>

<div class="panel" data-testid="deck-{kind}" role={kind === 'empty' ? 'status' : 'alert'}>
  <div class="inner">
    <div class="icon {nothing ? 'nothing' : kind}">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {#if nothing}
          <path d="M4 5h16v14H4zM4 16l4.500-4.500 3.500 3.500 3-3 5 5M9 9.500v.1" />
        {:else if kind === 'empty'}
          <path d="M5 12.500l4.500 4.500L19 7.500" />
        {:else if kind === 'expired'}
          <path d="M7 11V8a5 5 0 0 1 10 0v3M5.500 11h13v9h-13zM12 14.500v2" />
        {:else}
          <path d="M12 4l9 16H3zM12 10v4M12 17.200v.1" />
        {/if}
      </svg>
    </div>
    <h2>{t(partial ? 'deck.skippedTitle' : nothing ? 'deck.nothingTitle' : kind === 'empty' ? 'deck.emptyTitle' : 'deck.errorTitle')}</h2>
    <p>
      {partial ? t('deck.skippedText', { count: skipped }) : kind === 'empty' ? t(nothing ? 'deck.nothingText' : 'deck.emptyText') : errorText(kind === 'expired' ? 'account_expired' : (error ?? 'internal'))}
    </p>

    {#if kind === 'empty' && stats && !nothing}
      <dl>
        <div><dt>{t('deck.reviewed')}</dt><dd>{num.format(stats.reviewed)}</dd></div>
        <div><dt>{t(totalKey)}</dt><dd>{num.format(stats.total)}</dd></div>
      </dl>
      <div class="bar" aria-hidden="true"><span style:transform="scaleX({share})"></span></div>
    {/if}
    {#if kind === 'empty' && showFilterHint}<p class={["hint", { keep: nothing }]}>{t('deck.emptyFilters')}</p>{/if}

    {#if kind !== 'expired'}
      <button type="button" onclick={onRetry}>{t(kind === 'empty' ? 'deck.checkAgain' : 'deck.retry')}</button>
    {/if}
  </div>
</div>

<style>
  .panel {
    position: absolute;
    inset: 0;
    display: flex;
    overflow-y: auto;
    container-type: size;
    border-radius: var(--radius-card);
    border: 1px solid var(--color-line);
    background: radial-gradient(120% 80% at 50% 0%, var(--color-surface-2), var(--color-surface));
    text-align: center;
  }
  .inner {
    margin: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.75rem;
    padding: 1.25rem;
    width: 100%;
    max-width: 24rem;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 72px;
    height: 72px;
    border-radius: 50%;
    color: var(--color-warn);
    background: color-mix(in srgb, currentColor 14%, transparent);
  }
  .icon.empty { color: var(--color-keep); }
  .icon.nothing { color: var(--color-muted); }
  svg {
    width: 36px;
    height: 36px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  h2 { margin: 0; font-size: 1.375rem; font-weight: 700; }
  p { margin: 0; color: var(--color-muted); line-height: 1.5; text-wrap: balance; }
  .hint { font-size: 0.875rem; }
  dl { display: flex; gap: 0.75rem; width: 100%; margin: 0.5rem 0 0; }
  dl > div {
    flex: 1;
    display: flex;
    flex-direction: column-reverse;
    /* przy column-reverse to góra: liczby równo także, gdy jeden podpis się łamie */
    justify-content: flex-end;
    padding: 0.75rem;
    border-radius: 1rem;
    background: var(--color-bg);
    border: 1px solid var(--color-line);
  }
  dt { font-size: 0.75rem; color: var(--color-muted); }
  dd { margin: 0; font-size: 1.75rem; font-weight: 700; font-variant-numeric: tabular-nums; }
  .bar { width: 100%; height: 6px; flex: none; border-radius: 3px; background: var(--color-line); overflow: hidden; }
  .bar span { display: block; height: 100%; background: var(--color-keep); transform-origin: left; }
  button {
    flex: none;
    min-height: 48px;
    margin-top: 0.5rem;
    padding: 0 1.75rem;
    border: 0;
    border-radius: 999px;
    background: var(--color-accent);
    color: var(--color-bg);
    font-weight: 700;
    cursor: pointer;
    /* nawet gdy treść się nie mieści, przycisk zostaje w całości na widoku */
    position: sticky;
    bottom: 0.5rem;
    box-shadow: 0 0 0 0.5rem color-mix(in srgb, var(--color-surface) 85%, transparent);
  }
  /* niski telefon (np. 360×640): ciaśniej, ale ikona, pasek i odstęp nad przyciskiem zostają;
     cień przycisku ma 0.5rem, więc mniejsza przerwa zasłaniałaby tekst nad nim */
  @container (max-height: 440px) {
    .inner { gap: 0.6rem; padding: 0.75rem; }
    .icon { width: 48px; height: 48px; flex: none; }
    .icon svg { width: 26px; height: 26px; }
    h2 { font-size: 1.125rem; }
    p { font-size: 0.875rem; line-height: 1.35; }
    dd { font-size: 1.25rem; }
    dl { margin: 0; }
    dl > div { padding: 0.4rem; }
    button { margin-top: 0.25rem; min-height: 44px; }
  }
  @container (max-height: 360px) {
    .inner { gap: 0.4rem; padding: 0.6rem 0.75rem; }
    .icon { display: none; }
    dl > div { padding: 0.3rem; }
    button { margin-top: 0; }
  }
  @container (max-height: 300px) {
    /* przy pustej bibliotece podpowiedź o filtrach to jedyna wskazówka – zostaje */
    .hint:not(.keep), .bar { display: none; }
  }
  @media (max-height: 540px) {
    .inner { gap: 0.4rem; padding: 0.75rem; }
    .icon { width: 44px; height: 44px; }
    .icon svg { width: 24px; height: 24px; }
    dd { font-size: 1.25rem; }
    dl { margin: 0; }
    dl > div { padding: 0.35rem; }
    button { margin-top: 0; min-height: 44px; }
  }
</style>
