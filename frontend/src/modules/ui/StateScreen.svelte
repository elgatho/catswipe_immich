<!-- Pełny ekran stanu: ikona, tytuł, opis i opcjonalna akcja. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon, { type IconName } from './Icon.svelte';

  let {
    icon,
    title,
    text,
    notes = [],
    children,
  }: { icon: IconName; title: string; text: string; notes?: string[]; children?: Snippet } = $props();
</script>

<!-- niskie ekrany: mniejsze odstępy; telefon poziomo: opis obok akcji, żeby przycisk był widoczny -->
<div class="flex h-full flex-col overflow-y-auto">
  <div class="m-auto flex w-full max-w-sm flex-col items-center px-6 py-8 text-center short:py-3 wide-short:max-w-3xl wide-short:flex-row wide-short:gap-6 wide-short:py-2">
    <div class="flex min-w-0 flex-col items-center wide-short:flex-1">
      <span class="mb-5 flex size-20 shrink-0 items-center justify-center rounded-3xl border border-line bg-surface text-accent short:mb-3 short:size-12 short:rounded-2xl [@media(max-height:600px)]:hidden">
        <Icon name={icon} size={36} />
      </span>
      <h1 class="text-2xl font-bold text-balance short:text-xl">{title}</h1>
      <p class="mt-2 leading-relaxed text-pretty text-muted short:text-sm">{text}</p>
      {#each notes as note (note)}<p class="mt-2 text-sm text-pretty text-muted short:text-xs">{note}</p>{/each}
    </div>
    {#if children}<div class="mt-6 w-full text-left short:mt-3 wide-short:mt-0 wide-short:w-80 wide-short:shrink-0">{@render children()}</div>{/if}
  </div>
</div>
