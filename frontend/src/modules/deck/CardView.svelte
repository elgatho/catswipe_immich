<!-- Zawartość jednej karty: rozmyte tło, zdjęcie lub film, pieczątki gestu. -->
<script lang="ts">
  import type { Card } from '../../api/types';
  import { t } from '../../i18n/index.svelte';
  import { paintBackdrop } from './blur';

  let {
    card,
    imageSrc,
    videoSrc,
    active,
    zoomed,
    muted,
    onToggleMute,
    onZoomReset,
    onPainted,
    onImageError,
    onGone,
    onSkip,
  }: {
    card: Card;
    imageSrc: string;
    videoSrc: string;
    active: boolean;
    zoomed: boolean;
    muted: boolean;
    onToggleMute: () => void;
    onZoomReset: () => void;
    /** czy zdjęcie (podgląd) lub film faktycznie widać na karcie */
    onPainted: (painted: boolean) => void;
    onImageError: () => void;
    /** serwer odpowiada 404: zasobu już nie ma */
    onGone: () => void;
    /** zdjęcia nie da się zobaczyć: odłóż je bez decyzji */
    onSkip: () => void;
  } = $props();

  let backdrop: HTMLCanvasElement | undefined = $state();
  let loaded = $state(false);
  let failed = $state(false);
  let attempt = $state(0);
  let playing = $state(false);
  let videoFailed = $state(false);

  let alive = true;
  $effect(() => () => {
    alive = false;
    onPainted(false);
  });

  /** po dwóch klatkach przeglądarka na pewno namalowała to, co właśnie odsłoniliśmy */
  function markPainted(expected: number) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (alive && expected === attempt) onPainted(true);
    }));
  }

  async function onLoad(e: Event) {
    const img = e.currentTarget as HTMLImageElement;
    const current = attempt;
    await img.decode?.().catch(() => {});
    if (!alive || current !== attempt) return;
    loaded = true;
    if (backdrop) paintBackdrop(backdrop, img);
    markPainted(current);
  }

  /** <img> nie mówi, co poszło nie tak – pytamy o status, żeby odróżnić brak zasobu od błędu sieci */
  async function onError() {
    const current = attempt;
    const status = await fetch(imageSrc, { cache: 'no-store' }).then(
      (r) => (void r.body?.cancel().catch(() => {}), r.status),
      () => 0,
    );
    if (!alive || current !== attempt) return;
    if (status === 404) return onGone();
    failed = true;
    onImageError();
  }

  function onPlaying() {
    playing = true;
    markPainted(attempt);
  }

  function retry() {
    onPainted(false);
    failed = false;
    loaded = false;
    attempt++;
  }

  function player(node: HTMLVideoElement) {
    $effect(() => {
      node.muted = muted;
      node.play().catch(() => {
        // przeglądarka blokuje start z dźwiękiem
        node.muted = true;
        node.play().catch(() => {});
      });
    });
    return () => {
      node.pause();
      node.removeAttribute('src');
      node.load();
    };
  }
</script>

<div class="face">
  <canvas class={['backdrop', { shown: loaded }]} bind:this={backdrop} aria-hidden="true"></canvas>

  <div class="media" data-media>
    {#if failed}
      <div class="failed">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l4.5-4.5 3 3M14 12.5l2-2 4 4M3 3l18 18" /></svg>
        <p>{t('deck.imageFailed')}</p>
        {#if active}
          <div class="choices">
            <button type="button" class="pill" onclick={retry}>{t('deck.reload')}</button>
            <button type="button" class="pill" onclick={onSkip}>{t('deck.skip')}</button>
          </div>
        {/if}
      </div>
    {:else}
      {#key attempt}
        <img
          src={imageSrc}
          alt={t('deck.photo', { name: card.fileName })}
          class={{ shown: loaded }}
          draggable="false"
          decoding="async"
          onload={onLoad}
          onerror={onError}
        />
      {/key}
      {#if !loaded}<span class="spinner" aria-hidden="true"></span>{/if}
    {/if}
    {#if active && videoSrc && !videoFailed}
      <!-- svelte-ignore a11y_media_has_caption (prywatne filmy nie mają napisów) -->
      <video
        {@attach player}
        src={videoSrc}
        class={{ shown: playing }}
        muted
        autoplay
        loop
        playsinline
        preload="auto"
        disablepictureinpicture
        onplaying={onPlaying}
        onerror={() => (videoFailed = true)}
      ></video>
    {/if}
  </div>

  <div class="badges">
    {#if card.type === 'video'}
      <span class="badge">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M8 5.5v13l11-6.5z" /></svg>{t('deck.video')}
      </span>
    {/if}
    {#if card.isFavorite}
      <span class="badge icon-only" role="img" aria-label={t('deck.favorite')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.2 4.3 4.3 0 0 1 19.500 10c0 5.4-7.5 10-7.5 10z" /></svg>
      </span>
    {/if}
  </div>

  {#if active && videoSrc && !videoFailed}
    <button type="button" class="round mute" aria-label={t(muted ? 'deck.unmute' : 'deck.mute')} aria-pressed={!muted} onclick={onToggleMute}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 9.5h3.5L13 5v14l-5.500-4.500H4z" />
        {#if muted}<path d="M16.500 9.500l5 5M21.500 9.500l-5 5" />{:else}<path d="M16.500 8.500a5 5 0 0 1 0 7M19 6a8.500 8.500 0 0 1 0 12" />{/if}
      </svg>
    </button>
  {/if}
  {#if active && videoFailed}<p class="note">{t('deck.videoFailed')}</p>{/if}
  {#if active && zoomed}
    <button type="button" class="round zoom" aria-label={t('deck.zoomReset')} onclick={onZoomReset}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
    </button>
  {/if}

  <div class="tint tint-trash" aria-hidden="true"></div>
  <div class="tint tint-keep" aria-hidden="true"></div>
</div>
<!-- poza `.face`, żeby przy długim przeciąganiu nie przycinała ich krawędź karty -->
<div class="stamp stamp-trash" aria-hidden="true">{t('deck.stampDelete')}</div>
<div class="stamp stamp-keep" aria-hidden="true">{t('deck.stampKeep')}</div>

<style>
  .face {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: var(--radius-card);
    background: var(--color-surface);
    isolation: isolate;
  }
  .face::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.1);
    pointer-events: none;
  }
  .backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    transition: opacity 0.2s;
  }
  .backdrop.shown { opacity: 0.55; }
  .media {
    position: absolute;
    inset: 0;
    transform-origin: center;
  }
  img, video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    opacity: 0;
    user-select: none;
    -webkit-user-drag: none;
    -webkit-touch-callout: none;
    pointer-events: none;
  }
  img.shown, video.shown { opacity: 1; }
  .spinner {
    position: absolute;
    left: calc(50% - 18px);
    top: calc(50% - 18px);
    width: 36px;
    height: 36px;
    border-radius: 50%;
    border: 3px solid rgb(255 255 255 / 0.15);
    border-top-color: var(--color-accent);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .failed {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    padding: 1.5rem;
    text-align: center;
    color: var(--color-muted);
  }
  .failed svg { width: 56px; height: 56px; }
  .choices { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.75rem; }
  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  svg .solid { fill: currentColor; stroke: none; }
  .pill {
    min-height: 44px;
    padding: 0 1.25rem;
    border-radius: 999px;
    background: var(--color-surface-2);
    border: 1px solid var(--color-control);
    color: var(--color-ink);
    font-weight: 600;
    cursor: pointer;
  }
  .badges {
    position: absolute;
    left: 0.75rem;
    top: 0.75rem;
    display: flex;
    gap: 0.4rem;
  }
  .badge {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    height: 28px;
    padding: 0 0.7rem;
    border-radius: 999px;
    background: rgb(11 13 18 / 0.72);
    color: var(--color-ink);
    font-size: 0.75rem;
    font-weight: 600;
  }
  .badge svg { width: 13px; height: 13px; }
  .badge.icon-only { width: 28px; padding: 0; justify-content: center; color: var(--color-trash); }
  .round {
    position: absolute;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: rgb(11 13 18 / 0.72);
    color: var(--color-ink);
    border: 1px solid rgb(255 255 255 / 0.14);
    cursor: pointer;
    z-index: 2;
  }
  .round svg { width: 22px; height: 22px; }
  .mute { right: 0.75rem; bottom: 0.75rem; }
  /* na dole po lewej: u góry leży krótki komunikat */
  .zoom { left: 0.75rem; bottom: 0.75rem; }
  .note {
    position: absolute;
    left: 50%;
    /* środek karty: na dole leży toast z „Cofnij” */
    top: 50%;
    translate: -50% -50%;
    margin: 0;
    padding: 0.4rem 0.9rem;
    border-radius: 999px;
    background: rgb(11 13 18 / 0.8);
    font-size: 0.8rem;
    white-space: nowrap;
  }
  /* przezroczystość ustawia gest (tylko opacity i transform) */
  .tint, .stamp {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .tint { inset: 0; border-radius: inherit; }
  .tint-trash {
    background: linear-gradient(to left, transparent 20%, color-mix(in srgb, var(--color-trash) 45%, transparent));
    box-shadow: inset 0 0 0 3px var(--color-trash), inset 0 0 48px var(--color-trash);
  }
  .tint-keep {
    background: linear-gradient(to right, transparent 20%, color-mix(in srgb, var(--color-keep) 45%, transparent));
    box-shadow: inset 0 0 0 3px var(--color-keep), inset 0 0 48px var(--color-keep);
  }
  .stamp {
    top: 3.75rem;
    z-index: 3;
    padding: 0.3rem 1rem;
    border: 4px solid currentColor;
    border-radius: 0.9rem;
    background: rgb(11 13 18 / 0.72);
    font-size: clamp(1.5rem, 7vw, 2.25rem);
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .stamp-trash { right: 1.25rem; color: var(--color-trash); rotate: 12deg; }
  .stamp-keep { left: 1.25rem; color: var(--color-keep); rotate: -12deg; }
</style>
