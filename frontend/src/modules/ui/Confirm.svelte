<script lang="ts">
  import { t } from '../../i18n/index.svelte';
  import Dialog from './Dialog.svelte';

  let {
    title,
    text,
    confirmLabel,
    danger = false,
    describeError,
    onconfirm,
    oncancel,
  }: {
    title: string;
    text: string;
    confirmLabel: string;
    danger?: boolean;
    describeError: (error: unknown) => string;
    onconfirm: () => Promise<void>;
    oncancel: () => void;
  } = $props();

  let busy = $state(false);
  let error = $state('');

  async function confirm() {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await onconfirm();
    } catch (e) {
      error = describeError(e);
      busy = false;
    }
  }
</script>

<Dialog {title} onclose={() => !busy && oncancel()}>
  <p class="px-0 leading-relaxed text-muted">{text}</p>
  <p class="mt-2 text-sm text-trash" role="alert">{error}</p>
  <!-- gdy napisy się nie mieszczą obok siebie, przyciski idą w dwa rzędy zamiast łamać tekst -->
  <div class="mt-3 flex flex-wrap gap-3">
    <!-- pierwszy w kolejności = dostaje fokus: bezpieczny wybór -->
    <button class="h-12 flex-auto rounded-xl bg-surface-2 px-3 font-semibold whitespace-nowrap hover:brightness-125" disabled={busy} onclick={oncancel}>
      {t('app.cancel')}
    </button>
    <button
      class="h-12 flex-auto rounded-xl px-3 font-semibold whitespace-nowrap text-bg hover:brightness-110 disabled:opacity-70 {danger ? 'bg-trash' : 'bg-accent'}"
      disabled={busy}
      onclick={confirm}
    >
      {confirmLabel}
    </button>
  </div>
</Dialog>
