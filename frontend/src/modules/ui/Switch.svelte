<script lang="ts">
  let {
    label,
    hint,
    checked,
    onchange,
  }: { label: string; hint: string; checked: boolean; onchange: (checked: boolean) => void } = $props();
</script>

<button role="switch" aria-checked={checked} class="flex min-h-15 w-full items-center gap-3 py-2 text-left" onclick={() => onchange(!checked)}>
  <span class="min-w-0 flex-1">
    <span class="block font-medium">{label}</span>
    <span class="block text-sm text-muted">{hint}</span>
  </span>
  <span aria-hidden="true" class="h-7 w-12 shrink-0 rounded-full p-0.5 transition-colors {checked ? 'bg-accent' : 'bg-control'}">
    <span class="block size-6 rounded-full bg-white shadow transition-transform {checked ? 'translate-x-5' : ''}"></span>
  </span>
</button>
