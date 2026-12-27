<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { t } from '../../i18n/index.svelte';
  import Icon from '../ui/Icon.svelte';
  import { errorKey } from './errors';

  let {
    initialEmail = '',
    onlogin,
  }: {
    initialEmail?: string;
    onlogin: (email: string, password: string) => Promise<void>;
  } = $props();

  const uid = $props.id();
  let email = $state(untrack(() => initialEmail));
  let password = $state('');
  let visible = $state(false);
  let busy = $state(false);
  let error = $state<{ key: string; field: 'email' | 'password' | 'form' } | null>(null);
  let emailInput: HTMLInputElement;
  let passwordInput: HTMLInputElement;

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    error = null;
    if (!email.includes('@')) {
      error = { key: 'app.emailRequired', field: 'email' };
      emailInput.focus();
      return;
    }
    if (!password) {
      error = { key: 'app.passwordRequired', field: 'password' };
      passwordInput.focus();
      return;
    }
    busy = true;
    try {
      await onlogin(email.trim(), password);
      password = '';
    } catch (e) {
      const key = errorKey(e);
      const wrong = key === 'app.err.invalid_credentials';
      error = { key, field: wrong ? 'password' : 'form' };
      busy = false;
      if (wrong) {
        password = '';
        await tick();
        passwordInput.focus();
      }
    } finally {
      busy = false;
    }
  }

  const field =
    'block h-12 w-full rounded-xl border border-control bg-bg px-3.5 text-base text-ink aria-invalid:border-trash';
</script>

<form class="flex flex-col gap-3" method="post" novalidate onsubmit={submit}>
  <div>
    <label class="mb-1.5 block text-sm font-medium text-muted" for="{uid}-email">{t('app.email')}</label>
    <input
      bind:this={emailInput}
      bind:value={email}
      id="{uid}-email"
      class={field}
      type="email"
      name="email"
      autocomplete="username"
      autocapitalize="none"
      spellcheck="false"
      enterkeyhint="next"
      aria-invalid={error?.field === 'email'}
      aria-describedby={error ? `${uid}-error` : undefined}
    />
  </div>
  <div>
    <label class="mb-1.5 block text-sm font-medium text-muted" for="{uid}-password">{t('app.password')}</label>
    <div class="relative">
      <input
        bind:this={passwordInput}
        bind:value={password}
        id="{uid}-password"
        class="{field} pr-13"
        type={visible ? 'text' : 'password'}
        name="password"
        autocomplete="current-password"
        enterkeyhint="go"
        aria-invalid={error?.field === 'password'}
        aria-describedby={error ? `${uid}-error` : undefined}
      />
      <button
        type="button"
        class="absolute top-0.5 right-0.5 flex size-11 items-center justify-center rounded-lg text-muted hover:text-ink"
        aria-label={t(visible ? 'app.hidePassword' : 'app.showPassword')}
        aria-pressed={visible}
        onclick={() => (visible = !visible)}
      >
        <Icon name={visible ? 'eyeOff' : 'eye'} />
      </button>
    </div>
  </div>
  <div id="{uid}-error" role="alert">
    {#if error}
      <p class="flex items-start gap-2 rounded-xl border border-trash/40 bg-trash/10 px-3 py-2.5 text-sm text-ink">
        <span class="text-trash"><Icon name="alert" size={18} /></span>{t(error.key)}
      </p>
    {/if}
  </div>
  <button
    type="submit"
    class="flex h-12 items-center justify-center gap-2 rounded-xl bg-accent font-semibold text-bg transition hover:brightness-110 active:scale-[.98] disabled:opacity-70"
    disabled={busy}
  >
    {#if busy}<span class="size-4 animate-spin rounded-full border-2 border-bg/30 border-t-bg" aria-hidden="true"></span>{/if}
    {t(busy ? 'app.signingIn' : 'app.signIn')}
  </button>
</form>
