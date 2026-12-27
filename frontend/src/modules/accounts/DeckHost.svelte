<!-- Wiąże wywołania zwrotne talii z kontami, dla których powstała (spóźnione nie trafią na inne). -->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { Account } from '../../api/types';
  import DeckView from '../deck/DeckView.svelte';
  import { session } from './session.svelte';

  let { accounts }: { accounts: Account[] } = $props();
  const ids = untrack(() => accounts.map((a) => a.id));
  const filters = untrack(() => ({ ...session.filters }));
  let view: DeckView;
  // przy wyłączonym Immich `trash` jest zawsze false, więc wtedy nic nie wiemy
  const trash = $derived(session.health?.immich ? session.health.trash : null);
  onMount(() => {
    const off = ids.map((id) => session.registerDeck(id, {
      revert: (assetId) => view.revert(id, assetId),
      refuse: (assetId, reason) => view.refuse(id, assetId, reason),
    }));
    return () => off.forEach((f) => f());
  });
</script>

<DeckView
  bind:this={view}
  {trash}
  onTrashDisabled={() => session.trashDisabled()}
  onExpiredDecision={(id, name) => session.lostDecision(id, name)}
  onServerTrouble={() => void session.checkHealth()}
  onNotFound={() => void session.recheck()}
  onRefused={(id, assetId, name, reason) => session.deletionRefused(id, assetId, name, reason)}
  onAssetGone={async (id) => {
    await session.recheck();
    return session.accounts.some((a) => a.id === id);
  }}
  {accounts}
  {filters}
  onAuthExpired={(id) => session.expire(id)}
  onStats={(stats) => session.setStats(ids, stats)}
  onImageError={() => void session.recheck()}
  outcomes={{
    watch: (id, assetId, undoMs, name) => {
      session.outcomes.watch(id, assetId, undoMs, name);
      session.expectDeletion(undoMs);
    },
    forget: (id, assetId) => session.outcomes.forget(id, assetId),
  }}
/>
