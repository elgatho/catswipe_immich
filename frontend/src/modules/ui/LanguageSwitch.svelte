<script lang="ts">
  import { i18n, setLocale, t } from '../../i18n/index.svelte';
  const LOCALES = [['pl', 'PL', 'Polski'], ['en', 'EN', 'English']] as const;
</script>

<div class="flex rounded-full border border-control bg-bg p-0.5" role="group" aria-label={t('app.language')}>
  {#each LOCALES as [locale, short, name] (locale)}
    <button
      class="h-11 min-w-12 rounded-full px-3 text-sm font-semibold {i18n.locale === locale ? 'bg-accent text-bg' : 'text-muted hover:text-ink'}"
      aria-pressed={i18n.locale === locale}
      aria-label="{short} – {name}"
      lang={locale}
      onclick={() => setLocale(locale)}
    >{short}</button>
  {/each}
</div>
