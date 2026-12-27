<script lang="ts">
  import { onDestroy } from 'svelte';
  import { i18n, t } from '../../i18n/index.svelte';
  import type { Account } from '../../api/types';
  import Confirm from '../ui/Confirm.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';
  import LanguageSwitch from '../ui/LanguageSwitch.svelte';
  import Switch from '../ui/Switch.svelte';
  import { toast } from '../ui/toast.svelte';
  import Avatar from './Avatar.svelte';
  import LoginForm from './LoginForm.svelte';
  import { errorKey } from './errors';
  import { session } from './session.svelte';

  let { onclose }: { onclose: () => void } = $props();

  let view = $state<'menu' | 'add'>('menu');
  let confirm = $state<{ kind: 'reset' | 'remove'; account: Account } | null>(null);

  const percent = $derived(
    session.stats && session.stats.total > 0 ? Math.round((session.stats.reviewed / session.stats.total) * 100) : 0,
  );
  const number = (n: number) => n.toLocaleString(i18n.locale);

  const canMix = $derived(session.accounts.filter((a) => a.status !== 'expired').length >= 2);

  function pick(id: string) {
    session.pick(id);
    onclose();
  }

  function mix() {
    session.mixAll();
    onclose();
  }

  let open = true;
  onDestroy(() => (open = false));

  async function add(email: string, password: string) {
    // logowanie zakończone po zamknięciu formularza tylko dodaje konto
    const { account, switched } = await session.login(email, password, () => open && view === 'add');
    toast(t(switched ? 'app.added' : 'app.addedQuietly', { name: account.name }));
    if (switched) onclose();
  }

  async function run() {
    if (!confirm) return;
    const { kind, account } = confirm;
    if (kind === 'reset') {
      await session.resetKept(account.id);
      toast(t('app.resetDone'));
    } else {
      await session.remove(account.id);
      toast(t('app.removed'));
    }
    confirm = null;
    onclose();
  }

  const heading = 'mb-2 text-xs font-semibold tracking-wider text-muted uppercase';
  const action = 'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left font-medium hover:bg-surface-2';
</script>

<Dialog
  title={t(view === 'add' ? 'app.addAccount' : 'app.menuTitle')}
  variant="sheet"
  onback={view === 'add' ? () => (view = 'menu') : undefined}
  {onclose}
>
  {#if view === 'add'}
    <LoginForm onlogin={add} />
    <p class="mt-4 text-center text-sm text-muted">{t('app.privacy')}</p>
  {:else}
    <section aria-label={t('app.accounts')}>
      <h3 class={heading}>{t('app.accounts')}</h3>
      <ul class="flex flex-col gap-1.5">
        {#if canMix}
          <li>
            <button
              class="flex min-h-15 w-full items-center gap-3 rounded-2xl border px-3 py-2 text-left transition {session.mixed
                ? 'border-accent/60 bg-accent/12'
                : 'border-transparent bg-surface-2/60 hover:bg-surface-2'}"
              aria-current={session.mixed ? 'true' : undefined}
              onclick={mix}
            >
              <span class="flex size-10 shrink-0 items-center justify-center text-accent"><Icon name="reset" /></span>
              <span class="min-w-0 flex-1">
                <span class="block font-semibold">{t('app.mix')}</span>
                <span class="block text-sm text-muted">{t('app.mixHint')}</span>
              </span>
              {#if session.mixed}
                <span class="text-accent"><Icon name="check" /></span>
                <span class="sr-only">{t('app.active')}</span>
              {/if}
            </button>
          </li>
        {/if}
        {#each session.accounts as account (account.id)}
          {const current = $derived(!session.mixed && account.id === session.active?.id)}
          <li>
            <button
              class="flex min-h-15 w-full items-center gap-3 rounded-2xl border px-3 py-2 text-left transition {current
                ? 'border-accent/60 bg-accent/12'
                : 'border-transparent bg-surface-2/60 hover:bg-surface-2'}"
              aria-current={current ? 'true' : undefined}
              onclick={() => pick(account.id)}
            >
              <Avatar {account} />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-semibold">{account.name}</span>
                <span class="block truncate text-sm text-muted">{account.email}</span>
                {#if account.status === 'expired'}
                  <span class="mt-0.5 flex items-center gap-1 text-xs font-medium text-warn">
                    <Icon name="alert" size={13} />{t('app.expiredChip')}
                  </span>
                {/if}
              </span>
              {#if current}
                <span class="text-accent"><Icon name="check" /></span>
                <span class="sr-only">{t('app.active')}</span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
      <button class="{action} mt-1.5 text-accent" onclick={() => (view = 'add')}>
        <span class="flex size-10 items-center justify-center rounded-full border border-dashed border-accent/60">
          <Icon name="plus" />
        </span>
        {t('app.addAccount')}
      </button>
    </section>

    {#if session.stats}
      <section class="mt-5">
        <h3 class={heading}>{t('app.progress')}</h3>
        <div class="rounded-2xl bg-surface-2/60 p-4">
          <dl class="grid grid-cols-3 text-center">
            {#each [['app.reviewed', session.stats.reviewed], ['app.remaining', session.stats.remaining], ['app.total', session.stats.total]] as const as [key, value] (key)}
              <div class="flex flex-col-reverse">
                <dt class="text-xs text-muted">{t(key)}</dt>
                <dd class="text-xl font-bold tabular-nums">{number(value)}</dd>
              </div>
            {/each}
          </dl>
          <div
            class="mt-3 h-2 overflow-hidden rounded-full bg-line"
            role="progressbar"
            aria-label={t('app.progress')}
            aria-valuenow={percent}
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div class="h-full rounded-full bg-accent" style="width:{percent}%"></div>
          </div>
        </div>
      </section>
    {/if}

    <section class="mt-5">
      <h3 class={heading}>{t('app.show')}</h3>
      <div class="rounded-2xl bg-surface-2/60 px-3">
        <Switch
          label={t('app.videos')}
          hint={t('app.videosHint')}
          checked={session.filters.videos}
          onchange={(videos) => session.setFilters({ ...session.filters, videos })}
        />
        <div class="h-px bg-line"></div>
        <Switch
          label={t('app.favorites')}
          hint={t('app.favoritesHint')}
          checked={session.filters.favorites}
          onchange={(favorites) => session.setFilters({ ...session.filters, favorites })}
        />
      </div>
    </section>

    <section class="mt-5 flex items-center justify-between gap-3">
      <h3 class="{heading} !mb-0">{t('app.language')}</h3>
      <LanguageSwitch />
    </section>

    {#if session.mixed}
      <p class="mt-4 border-t border-line pt-3 text-sm text-muted">{t('app.mixAccountHint')}</p>
    {:else if session.active}
      {const account = $derived(session.active!)}
      <section class="mt-4 border-t border-line pt-2">
        <button class={action} onclick={() => (confirm = { kind: 'reset', account })}>
          <span class="text-muted"><Icon name="reset" /></span>{t('app.reset')}
        </button>
        <button class="{action} text-trash" onclick={() => (confirm = { kind: 'remove', account })}>
          <Icon name="logout" /><span class="min-w-0 truncate">{t('app.remove', { name: account.name })}</span>
        </button>
      </section>
    {/if}
  {/if}
</Dialog>

{#if confirm}
  <Confirm
    title={t(confirm.kind === 'reset' ? 'app.resetTitle' : 'app.removeTitle')}
    text={t(confirm.kind === 'reset' ? 'app.resetText' : 'app.removeText', {
      name: confirm.account.name,
      email: confirm.account.email,
    })}
    confirmLabel={t(confirm.kind === 'reset' ? 'app.resetConfirm' : 'app.removeConfirm')}
    danger={confirm.kind === 'remove'}
    describeError={(e) => t(errorKey(e))}
    onconfirm={run}
    oncancel={() => (confirm = null)}
  />
{/if}
