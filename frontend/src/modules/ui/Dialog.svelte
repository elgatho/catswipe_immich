<!-- sheet: arkusz od dołu (telefon) / panel z prawej (komputer); center: małe okno na środku -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { untrack } from 'svelte';
  import { t } from '../../i18n/index.svelte';
  import Icon from './Icon.svelte';
  import { modal } from './dialog';

  let {
    title,
    variant = 'center',
    onclose,
    onback,
    children,
  }: {
    title: string;
    variant?: 'sheet' | 'center';
    onclose: () => void;
    onback?: () => void;
    children: Snippet;
  } = $props();

  const uid = $props.id();
  let scrolled = $state(false);
  // funkcja musi być stała, inaczej okno otwierałoby się na nowo przy każdej zmianie
  const attach = untrack(() => modal(() => onclose()));
  const round = 'flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-ink';
</script>

<dialog {@attach attach} class="ui-dialog {variant}" aria-labelledby="{uid}-title">
  <div class="panel">
    <header
      class={['relative z-10 flex items-center gap-1 border-b px-3 pt-3 pb-1',
        scrolled ? 'border-line shadow-[0_8px_12px_-6px_rgb(0_0_0/0.7)]' : 'border-transparent']}
    >
      {#if onback}
        <button class={round} aria-label={t('app.back')} onclick={onback}><Icon name="back" /></button>
      {/if}
      <h2 id="{uid}-title" class="min-w-0 flex-1 px-2 text-lg font-bold text-balance">{title}</h2>
      {#if variant === 'sheet'}
        <button class={round} aria-label={t('app.close')} onclick={onclose}><Icon name="close" /></button>
      {/if}
    </header>
    <div class="body min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-2" onscroll={(e) => (scrolled = e.currentTarget.scrollTop > 0)}>
      {@render children()}
    </div>
  </div>
</dialog>

<style>
  .ui-dialog {
    position: fixed;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--color-ink);
    max-width: none;
    max-height: none;
    overflow: hidden;
  }
  .ui-dialog::backdrop { background: rgb(3 4 8 / 0.68); }
  .panel {
    display: flex;
    flex-direction: column;
    background: var(--color-surface);
    border: 1px solid var(--color-line);
    box-shadow: 0 24px 64px rgb(0 0 0 / 0.5);
  }
  .body { padding-bottom: max(1.25rem, env(safe-area-inset-bottom)); }

  .center { margin: auto; width: min(24rem, calc(100% - 2rem)); }
  .center .panel { max-height: calc(100dvh - 2rem); border-radius: var(--radius-card); animation: pop 180ms ease-out; }

  .sheet { margin: auto 0 0; width: 100%; }
  .sheet .panel {
    max-height: calc(100dvh - max(1.5rem, env(safe-area-inset-top)));
    border-radius: var(--radius-card) var(--radius-card) 0 0;
    border-bottom: 0;
    animation: up 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @media (min-width: 768px) {
    .sheet { margin: 0 0 0 auto; width: 25rem; height: 100%; }
    .sheet .panel {
      height: 100dvh;
      max-height: none;
      border-radius: var(--radius-card) 0 0 var(--radius-card);
      border-right: 0;
      animation-name: side;
    }
  }
  @keyframes up { from { transform: translateY(100%); } }
  @keyframes side { from { transform: translateX(100%); } }
  @keyframes pop { from { opacity: 0; transform: scale(0.95); } }
</style>
