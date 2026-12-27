<script lang="ts">
  import type { Account } from '../../api/types';
  import { avatarColors } from './avatarColors';
  import { session } from './session.svelte';

  let { account, size = 40 }: { account: Account; size?: number } = $props();
  const color = $derived(avatarColors(session.accounts).get(account.id));
</script>

<span
  aria-hidden="true"
  class="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-bg uppercase"
  style="width:{size}px;height:{size}px;font-size:{size * 0.42}px;background:{color}"
>{[...account.name.trim()][0] ?? '?'}</span>
