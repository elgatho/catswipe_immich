<!--
  Jedyne miejsce na krótkie komunikaty. `overlay` (skutek swipe'a) leży u góry sceny, więc zasłania
  tylko górę zdjęcia; komunikaty o kontach i ustawieniach dostają własny wiersz i nie zasłaniają
  niczego – także nowego zdjęcia.
-->
<script lang="ts">
  import { toasts } from './toast.svelte';

  let { overlay = false }: { overlay?: boolean } = $props();
  const toast = $derived(overlay ? toasts.deck : toasts.app);
</script>

<div class={['host', { overlay }]} role="status">
  {#if toast}
    {#key toast.id}
      <div class="toast {toast.tone}" data-testid="deck-toast">
        <span>{toast.text}</span>
        {#if toast.action}
          <button type="button" onclick={toast.action.run}>{toast.action.label}</button>
          <i aria-hidden="true" style:animation-duration="{toast.ms}ms"></i>
        {/if}
      </div>
    {/key}
  {/if}
</div>

<style>
  .host {
    flex: none;
    display: flex;
    justify-content: center;
    padding: 0 0.5rem;
    pointer-events: none;
  }
  .host:not(.overlay):not(:empty) { padding-top: 0.5rem; }
  .host.overlay {
    position: absolute;
    top: 0.5rem;
    left: 0;
    right: 0;
    z-index: 20;
  }
  .toast {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 44px;
    max-width: min(100%, 32rem);
    padding: 0.25rem 1rem;
    border-radius: 1.4rem;
    background: rgb(31 36 48 / 0.96);
    border: 1px solid var(--color-line);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.4);
    font-size: 0.875rem;
    font-weight: 600;
    line-height: 1.3;
    text-align: center;
    overflow: hidden;
    animation: rise 0.22s ease-out;
  }
  .toast.error {
    justify-content: center;
    min-height: 52px;
    background: var(--color-surface-2);
    padding: 0.25rem 0.75rem;
    border-radius: 0.75rem;
    font-size: 0.8125rem;
    font-weight: 500;
    line-height: 1.35;
    border-color: var(--color-warn);
  }
  .toast button {
    flex: none;
    pointer-events: auto;
    min-height: 44px;
    margin: -0.25rem -1rem -0.25rem 0;
    padding: 0 1rem;
    border: 0;
    background: none;
    color: var(--color-accent);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  .toast i {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 3px;
    background: var(--color-trash);
    transform-origin: left;
    animation: drain linear forwards;
  }
  @keyframes rise { from { opacity: 0; transform: translateY(-8px); } }
  @keyframes drain { to { transform: scaleX(0); } }
</style>
