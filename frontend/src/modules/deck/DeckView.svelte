<!--
  KONTRAKT. App.svelte renderuje:
    {#key konta + resetCounter} <DeckView ... /> {/key}
  DeckView wypełnia całą przestrzeń rodzica (flex-1, min-h-0); nagłówek należy do App.
-->
<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { Account, Action, Card, DeckStats, Refusal } from '../../api/types';
  import { api, previewUrl, videoUrl } from '../../api/client';
  import { i18n, t } from '../../i18n/index.svelte';
  import CardView from './CardView.svelte';
  import StatusPanel from './StatusPanel.svelte';
  import { createDeckController, type DeckEvent, type DeckState } from './controller';
  import { createMixedDeck } from './mixed';
  import Avatar from '../accounts/Avatar.svelte';
  import { formatDate, formatPlace, shortName } from './format';
  import {
    DOUBLE_TAP_ZOOM, NO_ZOOM, TAP_SLOP, clampZoom, commitDecision, containSize, dragProgress,
    dragRotation, isDoubleTap, isHorizontal, lockAxis, velocityX, zoomAround, type Sample, type Zoom,
  } from './gesture';
  import { errorText } from './messages';
  import { createPreloader } from './preload';
  import { clearNotice, notices, showNotice } from '../ui/notice.svelte';
  import ToastHost from '../ui/ToastHost.svelte';
  import { clearToast, toast, toasts } from '../ui/toast.svelte';
  import { keepStampsVisible } from './stamp';
  import { RETURNED_HOLD_MS, createTrashGuard } from './trashGuard';

  let {
    accounts,
    filters,
    onAuthExpired,
    onStats,
    onImageError,
    outcomes,
    trash = null,
    onTrashDisabled,
    onExpiredDecision,
    onServerTrouble,
    onNotFound,
    onAssetGone,
    onRefused,
  }: {
    /** jedno konto albo kilka na przemian */
    accounts: Account[];
    filters: { videos: boolean; favorites: boolean };
    /** sesja Immich wygasła – App pokazuje ponowne logowanie */
    onAuthExpired: (accountId: string) => void;
    onStats: (stats: DeckStats) => void;
    /** podgląd się nie wczytał – być może sesja wygasła */
    onImageError: () => void;
    /** pilnowanie, czy usunięcia konta naprawdę się wykonały */
    outcomes?: {
      watch(accountId: string, assetId: string, undoMs: number, name: string): void;
      forget(accountId: string, assetId: string): void;
    };
    /** czy kosz w Immich działa; null = nie wiadomo */
    trash?: boolean | null;
    onTrashDisabled?: () => void;
    /** swipe nie został zapisany, bo sesja wygasła – ekran logowania musi to powiedzieć */
    onExpiredDecision?: (accountId: string, name: string) => void;
    onServerTrouble?: () => void;
    /** serwer nie zna konta */
    onNotFound?: () => void;
    /** podgląd 404; false = zniknęło konto, nie zdjęcie */
    onAssetGone?: (accountId: string) => Promise<boolean>;
    /** serwer odmówił usunięcia, bo zdjęcie zmieniło się w Immich */
    onRefused?: (accountId: string, assetId: string, name: string, reason: Refusal) => void;
  } = $props();

  const accountIds = untrack(() => accounts.map((a) => a.id));
  const FLY_MS = 300;
  const SPRING = 'transform 420ms cubic-bezier(0.22, 1.35, 0.4, 1), opacity 250ms ease';

  let deck: DeckState = $state.raw({ cards: [], status: 'loading', error: null, stats: null, canUndo: false, trashBlocked: false, skipped: 0 });
  /** karty odlatujące – zostają w DOM do końca animacji */
  let leaving: { card: Card; dir: -1 | 1 }[] = $state.raw([]);
  let zoomed = $state(false);
  let muted = $state(true);
  /** za mało widać zdjęcia, żeby je ocenić – wtedy nie wolno go usunąć */
  let cramped = $state(false);
  let stage: HTMLDivElement;

  const current = $derived(deck.cards[0]);
  const ready = $derived(deck.status === 'ready');

  // stała kolejność w DOM: przestawienie węzła przerwałoby animację CSS
  let order: string[] = [];
  const view = $derived.by(() => {
    const map = new Map<string, { card: Card; role: number; dir: number }>();
    for (const g of leaving) map.set(g.card.id, { card: g.card, role: -1, dir: g.dir });
    deck.cards.slice(0, 3).forEach((card, i) => map.set(card.id, { card, role: i, dir: 0 }));
    order = [...order.filter((id) => map.has(id)), ...[...map.keys()].filter((id) => !order.includes(id))];
    return order.map((id) => map.get(id)!);
  });

  const cardEls = new Map<string, HTMLElement>();
  const enterFrom = new Map<string, -1 | 1>();
  const preloader = createPreloader();
  const guard = createTrashGuard();
  /** czy zdjęcie na wierzchu już widać – bez tego usuwanie jest wyłączone */
  let topPainted = $state(false);
  /** karta, którą straż pozwala już usunąć (atrybut `data-trash-ready`, czekają na niego testy E2E) */
  let armed: string | undefined = $state();
  let armTimer: ReturnType<typeof setTimeout> | undefined;

  function arm() {
    clearTimeout(armTimer);
    const wait = topId === undefined ? null : guard.readyIn(topId);
    armed = wait === 0 ? topId : undefined;
    if (wait) armTimer = setTimeout(arm, Math.ceil(wait));
  }
  let reducedMotion = false;
  let topId: string | undefined;
  /** karta, która sama wróciła na pustą talię – usunięcie dopiero po chwili */
  let heldId: string | undefined;
  const toastOwner = `deck:${accountIds.join()}`;
  /** najmniejszy widoczny kawałek karty (px), przy którym usuwanie ma sens */
  const MIN_PHOTO_H = 140;
  const MIN_PHOTO_W = 180;

  /** liczby ostatnio przekazane wyżej */
  let sentStats = '';

  function onDeck(next: DeckState) {
    if (next.cards[0]?.id !== topId) {
      // karta w ręku zniknęła bez gestu (odmowa, sprawdzenie po powrocie): następna nie od razu do kosza
      if (topId !== undefined && heldId === undefined && !leaving.some((g) => g.card.id === topId)
        && !next.cards.some((c) => c.id === topId) && next.cards.length && deck.cards[1]?.id === next.cards[0].id) {
        heldId = next.cards[0].id;
      }
      topId = next.cards[0]?.id;
      guard.setTop(topId, topId !== undefined && topId === heldId ? RETURNED_HOLD_MS : 0);
      heldId = undefined;
      topPainted = guard.painted(topId);
      arm();
      endDrag();
      resetZoom(false);
    }
    deck = next;
    preloader.set(next.cards.slice(0, 6).map((c) => previewUrl(controller.accountOf(c.id), c.id)));
    const stats = JSON.stringify(next.stats);
    if (next.stats && stats !== sentStats) {
      sentStats = stats;
      onStats(next.stats);
    }
  }

  const controller = createMixedDeck(accountIds, (accountId, changed) => createDeckController({
    api,
    accountId,
    filters: untrack(() => ({ videos: filters.videos, favorites: filters.favorites })),
    onChange: changed,
    onEvent: (e) => handleEvent(accountId, e),
    onAuthExpired: () => onAuthExpired(accountId),
    onExpiredDecision: (card) => onExpiredDecision?.(accountId, card.fileName),
    onLost: (e) => {
      // talia już nie istnieje (inne konto): komunikat zostaje przy koncie, którego dotyczy
      if (e.type === 'undoFailed') handleEvent(accountId, e);
      else lostNotice(accountId, e.card, e.unconfirmed ? 'deck.notice.unconfirmed' : 'deck.notice.notSaved');
    },
    onReconciled: (card) => {
      if (notices.items.some((n) => n.tag === `lost:${card.id}`)) lostNotice(accountId, card, 'deck.notice.notSaved');
    },
    onServerTrouble: () => onServerTrouble?.(),
    onNotFound: () => onNotFound?.(),
    onRefused: (assetId, name, reason) => onRefused?.(accountId, assetId, name, reason),
    outcomes: {
      watch: (assetId, undoMs, name) => outcomes?.watch(accountId, assetId, undoMs, name),
      forget: (assetId) => outcomes?.forget(accountId, assetId),
    },
    onTrashDisabled: () => onTrashDisabled?.(),
  }), onDeck);

  const owner = $derived(
    accounts.length > 1 && current ? accounts.find((a) => a.id === controller.accountOf(current.id)) : undefined,
  );

  /** Podgląd 404: zdjęcie zniknęło poza aplikacją (albo całe konto – wtedy talia i tak znika). */
  async function dropGone(id: string) {
    if ((await onAssetGone?.(controller.accountOf(id))) === false) return;
    // karta zmienia się sama: rozpoczęty gest przepada, a kosz czeka jak przy karcie, która wróciła
    if (id === topId) heldId = deck.cards[1]?.id;
    controller.drop(id);
  }

  /** usunięcie przyjęte przez serwer jednak się nie wykonało */
  export function revert(accountId: string, assetId: string) {
    if (deck.cards.length === 0) heldId = assetId;
    controller.revert(accountId, assetId);
  }

  /** serwer odmówił usunięcia: karta nie wraca, a Cofnij jej nie obejmuje */
  export function refuse(accountId: string, assetId: string, reason: Refusal) {
    controller.refuse(accountId, assetId, reason);
  }

  $effect(() => {
    const value = trash;
    if (value !== null) untrack(() => controller.setTrashBlocked(!value));
  });

  function showToast(tone: 'trash' | 'error' | 'info', text: string, ms = 2600, canUndo = false) {
    toast(text, ms, { tone, owner: toastOwner, action: canUndo ? { label: t('deck.undo'), run: undo } : undefined });
  }

  function hideToast() {
    clearToast(toastOwner);
  }

  function measure() {
    if (!stage) return;
    const r = stage.getBoundingClientRect();
    // pod kartą jest margines na karty z tyłu; liczy się tylko to, co mieści się w oknie
    const card = cardEls.get(topId ?? '');
    const bottom = r.top + (card?.offsetHeight ?? r.height - 22);
    const visible = Math.min(bottom, window.innerHeight) - Math.max(r.top, 0);
    cramped = visible < MIN_PHOTO_H || Math.min(r.width, window.innerWidth) < MIN_PHOTO_W;
  }

  function lostNotice(accountId: string, card: Card, key: string) {
    showNotice({ tag: `lost:${card.id}`, accountId, key, count: 1, name: shortName(card.fileName) });
  }

  /** ostatni swipe – tylko dla niego pokazujemy okno cofnięcia */
  let lastDecided: string | undefined;

  function handleEvent(accountId: string, e: DeckEvent) {
    if (e.type === 'decided') {
      clearNotice(`lost:${e.card.id}`);
      clearNotice(`undo:${e.card.id}`);
      if (e.action === 'trash' && lastDecided === e.card.id) showToast('trash', t('deck.toast.trash'), e.undoMs, true);
    } else if (e.type === 'restored') {
      if (e.auto) controller.unlog(e.card.id);
      if (e.auto && e.top) heldId = e.card.id;
      enterFrom.set(e.card.id, e.from === 'trash' ? -1 : 1);
      leaving = leaving.filter((g) => g.card.id !== e.card.id);
      if (lastDecided === e.card.id) lastDecided = undefined;
    } else if (e.type === 'undone') {
      clearNotice(`undo:${e.card.id}`);
      const key = { undone: 'deck.toast.undone', restored: 'deck.toast.restored', queued: 'deck.toast.restoreQueued' }[e.outcome];
      showToast('info', t(key), e.outcome === 'queued' ? 5000 : undefined);
    } else if (e.type === 'undoFailed' && e.action === 'trash' && e.code !== 'account_expired') {
      // ważne: zdjęcie i tak zniknie z biblioteki, więc komunikat nie może sam zniknąć
      hideToast();
      showNotice({
        tag: `undo:${e.card.id}`, accountId, key: e.sent ? 'deck.notice.undoSent' : 'deck.notice.undoPending', count: 1,
        name: shortName(e.card.fileName),
      });
    } else if (e.type === 'decideFailed' && e.unconfirmed) {
      // zdjęcie mogło trafić do kosza: komunikat nie może sam zniknąć
      lostNotice(accountId, e.card, 'deck.notice.unconfirmed');
      showToast('error', t('deck.toast.unconfirmed', { name: shortName(e.card.fileName) }), 6000);
    } else {
      const key = e.type === 'undoFailed' ? 'deck.toast.undoFailed'
        : e.returned === 'next' ? 'deck.toast.notSavedNext'
        : e.returned === 'top' ? 'deck.toast.notSavedBack'
        : 'deck.toast.decideFailed';
      // o wyłączonym koszu mówi już baner
      const reason = e.code === 'trash_disabled' && trash === false ? '' : errorText(e.code);
      showToast('error', t(key, { reason, name: shortName(e.card.fileName) }).trim(), 6000);
    }
  }

  function vibrate(pattern: number | number[]) {
    try { navigator.vibrate?.(pattern); } catch { /* bez wibracji */ }
  }

  function onPainted(id: string, value: boolean) {
    guard.setPainted(id, value);
    if (id === topId) {
      topPainted = value;
      arm();
    }
  }

  /** false = tego usunięcia nie wolno teraz przyjąć (drugie stuknięcie pomijamy po cichu) */
  function mayTrash(id: string): boolean {
    measure();
    if (cramped) {
      showToast('info', t('deck.toast.tooSmall'), 2500);
      return false;
    }
    const check = guard.check(id);
    if (check === 'loading') showToast('info', t('deck.toast.notLoaded'), 1800);
    return check === 'ok';
  }

  function decide(action: Action) {
    const card = deck.cards[0];
    if (!card || !ready) return;
    const dir = action === 'trash' ? -1 : 1;
    if (action === 'trash' && deck.trashBlocked) {
      controller.decide(action, card.id);
      springBack();
      return;
    }
    if (action === 'trash' && !mayTrash(card.id)) {
      springBack();
      return;
    }
    // nie da się ocenić zdjęcia, którego nie widać
    if (action === 'keep' && !topPainted) {
      showToast('info', t('deck.toast.notLoaded'), 1800);
      springBack();
      return;
    }
    const ghost = { card, dir: dir as -1 | 1 };
    leaving = [...leaving, ghost];
    lastDecided = card.id;
    if (action === 'keep' || toasts.deck?.tone !== 'trash') hideToast();
    if (!controller.decide(action, card.id)) {
      leaving = leaving.filter((g) => g !== ghost);
      return;
    }
    vibrate(action === 'trash' ? [18, 40, 18] : 14);
    setTimeout(() => (leaving = leaving.filter((g) => g !== ghost)), FLY_MS + 40);
  }

  function skip() {
    const card = deck.cards[0];
    if (!card || !ready) return;
    hideToast();
    controller.skip(card.id);
  }

  function undo() {
    if (!deck.canUndo) return;
    endDrag();
    hideToast();
    if (controller.undo()) vibrate(10);
  }

  // ---------- położenie kart (tylko transform i opacity) ----------

  const rest = (depth: number) => `translate3d(0, ${depth * 11}px, 0) scale(${1 - depth * 0.05})`;

  function setGlow(el: HTMLElement, dx: number, progress: number) {
    for (const [name, on] of [['trash', dx < 0], ['keep', dx > 0]] as const) {
      const value = on ? progress : 0;
      const tint = el.querySelector<HTMLElement>(`.tint-${name}`);
      const stamp = el.querySelector<HTMLElement>(`.stamp-${name}`);
      if (tint) tint.style.opacity = String(value);
      if (stamp) {
        stamp.style.translate = '';
        stamp.style.opacity = String(Math.min(1, value * 1.25));
        stamp.style.scale = String(1.25 - value * 0.25);
      }
    }
  }

  function layout() {
    if (!stage) return;
    const width = stage.clientWidth;
    for (const item of view) {
      const el = cardEls.get(item.card.id);
      if (!el) continue;
      if (item.role < 0) {
        el.style.zIndex = '10';
        el.style.transition = `transform ${FLY_MS}ms cubic-bezier(0.3, 0.5, 0.6, 1), opacity ${FLY_MS}ms ease-in`;
        el.classList.remove('dragging');
        setGlow(el, item.dir, 1);
        if (!reducedMotion) {
          el.style.transform = `translate3d(${item.dir * (width + el.offsetWidth) * 0.75}px, 20px, 0) rotate(${item.dir * 18}deg)`;
        }
        el.style.opacity = '0';
        continue;
      }
      el.style.zIndex = String(3 - item.role);
      if (drag.mode === 'swipe' && drag.id === item.card.id) continue;
      const from = enterFrom.get(item.card.id);
      if (from !== undefined) {
        enterFrom.delete(item.card.id);
        el.style.transition = 'none';
        el.style.opacity = '0';
        if (!reducedMotion) el.style.transform = `translate3d(${from * width}px, 20px, 0) rotate(${from * 14}deg)`;
        void el.offsetWidth; // zatwierdza pozycję startową
      }
      // nowa karta z tyłu pojawia się płynnie
      if (!el.style.transform && item.role === 2) {
        el.style.transform = rest(3);
        el.style.opacity = '0';
        void el.offsetWidth;
      }
      el.style.transition = SPRING;
      el.style.transform = rest(item.role);
      el.style.opacity = item.role === 2 ? '0.7' : '1';
      setGlow(el, 0, 0);
    }
  }

  $effect(() => {
    void view;
    // po `tick` nowe karty są już w DOM i zarejestrowane
    void tick().then(layout);
  });

  $effect(() => {
    const next = { videos: filters.videos, favorites: filters.favorites };
    untrack(() => controller.setFilters(next));
  });

  function register(id: string) {
    return (node: HTMLElement) => {
      cardEls.set(id, node);
      return () => {
        if (cardEls.get(id) === node) cardEls.delete(id);
      };
    };
  }

  // ---------- gesty ----------

  type Point = { x: number; y: number };
  const pointers = new Map<number, Point>();
  const drag = {
    mode: 'idle' as 'idle' | 'pending' | 'swipe' | 'pan' | 'pinch',
    id: undefined as string | undefined,
    start: { x: 0, y: 0 },
    delta: { x: 0, y: 0 },
    startZoom: NO_ZOOM,
    startDistance: 1,
    low: false,
    moved: false,
    samples: [] as Sample[],
    frame: 0,
  };
  let zoom: Zoom = NO_ZOOM;
  let lastTap: Sample | null = null;

  function fromCentre(p: Point): Point {
    const r = stage.getBoundingClientRect();
    return { x: p.x - (r.left + r.width / 2), y: p.y - (r.top + r.height / 2) };
  }

  function applyZoom(next: Zoom, animate = false) {
    const el = topId ? cardEls.get(topId) : undefined;
    const media = el?.querySelector<HTMLElement>('[data-media]');
    const card = deck.cards[0];
    if (!el || !media || !card) return;
    const frame = { width: el.offsetWidth, height: el.offsetHeight };
    zoom = clampZoom(next, frame, containSize(frame, card.ratio));
    media.style.transition = animate ? 'transform 220ms ease-out' : 'none';
    media.style.transform = zoom.scale === 1 ? '' : `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.scale})`;
    zoomed = zoom.scale > 1.01;
  }

  function resetZoom(animate = true) {
    if (zoom.scale !== 1) applyZoom(NO_ZOOM, animate);
    zoom = NO_ZOOM;
    zoomed = false;
  }

  function draw() {
    drag.frame = 0;
    const el = drag.id ? cardEls.get(drag.id) : undefined;
    if (!el || drag.mode !== 'swipe') return;
    const width = stage.clientWidth;
    const { x, y } = drag.delta;
    const progress = dragProgress(x, width);
    const angle = reducedMotion ? 0 : dragRotation(x, width, drag.low);
    el.style.transform = `translate3d(${x}px, ${y * 0.35}px, 0) rotate(${angle}deg)`;
    // bez pieczątki, gdy puszczenie i tak niczego nie rozstrzygnie
    const inert = !topPainted || !isHorizontal(x, y) || (x < 0 && deck.trashBlocked);
    setGlow(el, inert ? 0 : x, progress);
    keepStampsVisible(el, stage.parentElement!.getBoundingClientRect(), angle);
    deck.cards.slice(1, 3).forEach((card, i) => {
      const behind = cardEls.get(card.id);
      if (!behind) return;
      behind.style.transition = 'none';
      behind.style.transform = rest(i + 1 - progress);
    });
  }

  function endDrag() {
    cancelAnimationFrame(drag.frame);
    drag.frame = 0;
    drag.mode = 'idle';
    drag.id = undefined;
    pointers.clear();
    for (const el of cardEls.values()) el.classList.remove('dragging');
  }

  function springBack() {
    cancelAnimationFrame(drag.frame);
    drag.frame = 0;
    drag.mode = 'idle';
    drag.id = undefined;
    for (const el of cardEls.values()) el.classList.remove('dragging');
    layout();
  }

  function onPointerDown(e: PointerEvent) {
    if (!ready || e.button > 0) return;
    const target = e.target as Element;
    if (!target.closest('.card') || target.closest('button')) {
      // drugi palec gdziekolwiek na scenie przerywa swipe
      if (!e.isPrimary && (drag.mode === 'pending' || drag.mode === 'swipe')) {
        drag.moved = true;
        springBack();
      }
      return;
    }
    // zgubiony pointerup nie może zamienić następnego dotknięcia w szczypanie
    if (e.isPrimary) pointers.clear();
    // drugi palec, gdy pierwszy leży poza kartą, niczego nie zaczyna
    else if (pointers.size === 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch { /* wskaźnik już nieaktywny */ }
    if (pointers.size === 2) {
      if (drag.mode === 'swipe') springBack();
      const [a, b] = [...pointers.values()];
      drag.mode = 'pinch';
      drag.startZoom = zoom;
      drag.startDistance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      drag.start = fromCentre({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      drag.moved = true;
    } else if (pointers.size === 1) {
      drag.mode = zoom.scale > 1.01 ? 'pan' : 'pending';
      drag.id = topId;
      drag.start = { x: e.clientX, y: e.clientY };
      drag.delta = { x: 0, y: 0 };
      drag.startZoom = zoom;
      drag.moved = false;
      drag.samples = [{ x: e.clientX, y: e.clientY, t: e.timeStamp }];
      const r = stage.getBoundingClientRect();
      drag.low = e.clientY > r.top + r.height * 0.6;
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!pointers.has(e.pointerId) || drag.mode === 'idle') return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (drag.mode === 'pinch') {
      if (pointers.size < 2) return;
      const [a, b] = [...pointers.values()];
      const scale = drag.startZoom.scale * (Math.hypot(a.x - b.x, a.y - b.y) / drag.startDistance);
      const mid = fromCentre({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      applyZoom(zoomAround(drag.startZoom, drag.start, mid, scale));
      return;
    }
    const dx = e.clientX - drag.start.x;
    const dy = e.clientY - drag.start.y;
    if (Math.hypot(dx, dy) > TAP_SLOP) drag.moved = true;
    if (drag.mode === 'pan') {
      applyZoom({ scale: drag.startZoom.scale, x: drag.startZoom.x + dx, y: drag.startZoom.y + dy });
      return;
    }
    drag.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    if (drag.samples.length > 8) drag.samples.shift();
    if (drag.mode === 'pending') {
      if (!drag.moved) return;
      const el = drag.id ? cardEls.get(drag.id) : undefined;
      if (!el) return;
      // oś ustalana raz: ruch zaczęty w pionie nie stanie się decyzją
      if (lockAxis(dx, dy) === 'y') {
        drag.mode = 'idle';
        return;
      }
      drag.mode = 'swipe';
      el.classList.add('dragging');
      el.style.transition = 'none';
    }
    drag.delta = { x: dx, y: dy };
    drag.frame ||= requestAnimationFrame(draw);
  }

  function onPointerUp(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return;
    if (drag.mode === 'pinch') {
      if (pointers.size >= 2) return;
      if (zoom.scale < 1.08) resetZoom();
      const [left] = [...pointers.values()];
      if (left && zoom.scale > 1) {
        drag.mode = 'pan';
        drag.start = { ...left };
        drag.startZoom = zoom;
      } else {
        drag.mode = 'idle';
        pointers.clear();
      }
      return;
    }
    if (drag.mode === 'swipe') {
      const dx = e.clientX - drag.start.x;
      const action = commitDecision(dx, e.clientY - drag.start.y, velocityX(drag.samples, e.timeStamp), stage.clientWidth);
      if (action && drag.id === topId) {
        cancelAnimationFrame(drag.frame);
        drag.frame = 0;
        drag.mode = 'idle';
        decide(action);
      } else {
        springBack();
      }
      return;
    }
    if (!drag.moved) {
      const tap = { x: e.clientX, y: e.clientY, t: e.timeStamp };
      if (isDoubleTap(lastTap, tap)) {
        lastTap = null;
        if (zoom.scale > 1.01) resetZoom();
        else {
          const at = fromCentre(tap);
          applyZoom(zoomAround(NO_ZOOM, at, at, DOUBLE_TAP_ZOOM), true);
        }
      } else {
        lastTap = tap;
      }
    }
    drag.mode = 'idle';
  }

  function onPointerCancel(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return;
    if (drag.mode === 'swipe') springBack();
    if (pointers.size === 0) drag.mode = 'idle';
  }

  function onWheel(e: WheelEvent) {
    if (!ready || drag.mode !== 'idle') return;
    e.preventDefault();
    const at = fromCentre({ x: e.clientX, y: e.clientY });
    applyZoom(zoomAround(zoom, at, at, zoom.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002))));
  }

  // ---------- klawiatura ----------

  function modalOpen(): boolean {
    return [...document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"], [aria-modal="true"]')]
      .some((el) => el.checkVisibility?.({ visibilityProperty: true }) ?? true);
  }

  function onKey(e: KeyboardEvent) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const key = e.key.toLowerCase();
    if (key !== 'arrowleft' && key !== 'arrowright' && key !== 'z' && key !== 'escape') return;
    if (modalOpen()) return;
    e.preventDefault();
    // przytrzymany klawisz nie może seryjnie usuwać
    if (e.repeat) return;
    if (key === 'arrowleft') decide('trash');
    else if (key === 'arrowright') decide('keep');
    else if (key === 'z') undo();
    else resetZoom();
  }

  onMount(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotion = motion.matches;
    const onMotion = () => (reducedMotion = motion.matches);
    const onOnline = () => {
      if (deck.status === 'error') controller.retry();
    };
    const onResize = () => {
      measure();
      resetZoom(false);
      if (drag.mode === 'idle') layout();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void controller.verify();
    };
    document.addEventListener('visibilitychange', onVisible);
    motion.addEventListener('change', onMotion);
    window.addEventListener('online', onOnline);
    const observer = new ResizeObserver(onResize);
    observer.observe(stage);
    window.addEventListener('resize', measure);
    controller.start();
    return () => {
      controller.destroy();
      endDrag();
      observer.disconnect();
      window.removeEventListener('resize', measure);
      hideToast();
      clearTimeout(armTimer);
      motion.removeEventListener('change', onMotion);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  });
</script>

<svelte:window onkeydown={onKey} />

<section class="deck" aria-label={t('deck.label')} data-testid="deck">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class={['stage', { gestures: ready }]}
    data-testid="deck-stage"
    bind:this={stage}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerCancel}
    onwheel={onWheel}
    oncontextmenu={(e) => e.preventDefault()}
  >
    {#each view as item (item.card.id)}
      <div
        class="card"
        data-testid={item.role === 0 ? 'deck-card' : undefined}
        data-id={item.card.id}
        data-trash-ready={item.role === 0 && armed === item.card.id && !cramped ? '' : undefined}
        aria-hidden={item.role !== 0}
        inert={item.role !== 0}
        {@attach register(item.card.id)}
      >
        <CardView
          card={item.card}
          imageSrc={previewUrl(controller.accountOf(item.card.id), item.card.id)}
          videoSrc={item.card.type === 'video' ? videoUrl(controller.accountOf(item.card.id), item.card.id) : ''}
          active={item.role === 0}
          zoomed={item.role === 0 && zoomed}
          {muted}
          onToggleMute={() => (muted = !muted)}
          onPainted={(value) => onPainted(item.card.id, value)}
          {onImageError}
          onGone={() => void dropGone(item.card.id)}
          onSkip={skip}
          onZoomReset={() => resetZoom()}
        />
      </div>
    {/each}

    {#if deck.status === 'loading'}
      <div class="skeleton" data-testid="deck-loading" role="status" aria-label={t('deck.loading')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l4.500-4.500 3.500 3.500 3-3 5 5M9 9.500v.1" /></svg>
        <span>{t('deck.loading')}…</span>
      </div>
    {:else if deck.status === 'empty' || deck.status === 'error' || deck.status === 'expired'}
      <div class="status">
        <StatusPanel
          kind={deck.status}
          error={deck.error}
          stats={deck.stats}
          {filters}
          skipped={deck.skipped}
          onRetry={() => controller.retry(deck.status === 'empty')}
        />
      </div>
    {/if}

    {#if cramped && ready}
      <p class="cramped">{t('deck.toast.tooSmall')}</p>
    {/if}

    <ToastHost overlay />
  </div>

  <div class="side">
    <div class="meta" data-testid="deck-meta">
      {#if current}
        {#key current.id}
          <div class="meta-in">
            <p class="date">{formatDate(current.takenAt, i18n.locale)}</p>
            <p class="detail">
              {#if owner}
                <span class="owner" data-testid="deck-owner"><Avatar account={owner} size={16} />{owner.name}</span>
              {/if}
              {#if formatPlace(current)}
                <span class="place">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.500-5.800-6.500-11a6.500 6.500 0 0 1 13 0c0 5.200-6.500 11-6.500 11zM12 12.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400z" /></svg>
                  {formatPlace(current)}
                </span>
              {/if}
              <span class="file">{current.fileName}</span>
            </p>
          </div>
        {/key}
      {:else if deck.status === 'loading'}
        <div class="meta-in"><span class="line"></span><span class="line short"></span></div>
      {/if}
    </div>

    <div class="actions">
      <button type="button" class={['action', 'trash', { blocked: deck.trashBlocked }]} aria-label={t('deck.deleteLabel')} aria-keyshortcuts="ArrowLeft" aria-disabled={deck.trashBlocked ? 'true' : undefined} disabled={!ready || !topPainted || cramped} onclick={() => decide('trash')}>
        <span class="disc"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10 11v5M14 11v5" /></svg></span>
        <span class="caption">{t('deck.delete')}</span>
      </button>
      <button type="button" class="action undo" aria-label={t('deck.undoLabel')} aria-keyshortcuts="Z" disabled={!deck.canUndo || deck.status === 'expired'} onclick={undo}>
        <span class="disc"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5L4 10l5 5M4 10h10a6 6 0 0 1 0 12h-2" transform="translate(0 -1.500)" /></svg></span>
        <span class="caption">{t('deck.undo')}</span>
      </button>
      <button type="button" class="action keep" aria-label={t('deck.keepLabel')} aria-keyshortcuts="ArrowRight" disabled={!ready || !topPainted} onclick={() => decide('keep')}>
        <span class="disc"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7.500-4.600-7.500-10.200A4.300 4.300 0 0 1 12 7a4.300 4.300 0 0 1 7.500 2.800C19.500 15.400 12 20 12 20z" /></svg></span>
        <span class="caption">{t('deck.keep')}</span>
      </button>
    </div>
  </div>
</section>

<style>
  .deck {
    flex: 1;
    min-height: 0;
    min-width: 0;
    height: 100%;
    width: 100%;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    /* safe-area (także dolną) dodaje powłoka App – tu tylko własny oddech */
    /* zawartość max 60rem, ale bez przycinania odlatującej karty przed krawędzią okna */
    padding: 0.5rem max(0.75rem, calc((100% - 58.5rem) / 2)) 0.6rem;
    user-select: none;
    -webkit-user-select: none;
  }
  /* przeciągana karta wychodzi poza scenę: nad nagłówek, ale pod przyciski */
  .stage {
    position: relative;
    z-index: 11;
    flex: 1;
    min-height: 0;
    min-width: 0;
  }
  .stage.gestures { touch-action: none; }
  /* 22px pod kartą na wystające karty z tyłu */
  .card, .skeleton, .status {
    position: absolute;
    inset: 0 0 22px 0;
  }
  .card {
    transform-origin: 50% 100%;
    will-change: transform, opacity;
    border-radius: var(--radius-card);
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.45);
    cursor: grab;
  }
  .card:global(.dragging) { cursor: grabbing; }
  .card :global(.tint), .card :global(.stamp) { transition: opacity 0.18s, scale 0.18s, translate 0.18s; }
  .card:global(.dragging) :global(.tint), .card:global(.dragging) :global(.stamp) { transition: none; }

  .skeleton {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    border-radius: var(--radius-card);
    background: var(--color-surface);
    color: var(--color-muted);
    font-size: 0.9rem;
    overflow: hidden;
  }
  .skeleton::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(105deg, transparent 30%, rgb(255 255 255 / 0.06) 50%, transparent 70%);
    animation: shimmer 1.4s ease-in-out infinite;
  }
  .skeleton svg { width: 48px; height: 48px; }
  @keyframes shimmer { from { transform: translateX(-100%); } to { transform: translateX(100%); } }

  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .cramped {
    position: absolute;
    inset: auto 0.5rem 24px;
    z-index: 15;
    margin: 0;
    padding: 0.25rem 0.5rem;
    border-radius: 0.75rem;
    background: rgb(11 13 18 / 0.85);
    color: var(--color-warn);
    font-size: 0.75rem;
    text-align: center;
    pointer-events: none;
  }

  .side {
    position: relative;
    z-index: 12;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .meta { position: relative; height: 2.9rem; min-width: 0; text-align: center; }
  .meta-in {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.15rem;
    animation: fade 0.18s ease-out;
  }
  @keyframes fade { from { opacity: 0; } }
  .meta p { margin: 0; max-width: 100%; }
  .date { font-size: 1.0625rem; font-weight: 700; line-height: 1.4; }
  .owner { display: inline-flex; align-items: center; gap: 0.3rem; min-width: 0; max-width: 45%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--color-text, inherit); font-weight: 600; }
  .detail {
    display: flex;
    justify-content: center;
    gap: 0.75rem;
    font-size: 0.8125rem;
    color: var(--color-muted);
    line-height: 1.4;
    white-space: nowrap;
    width: 100%;
  }
  .place { display: inline-flex; align-items: center; gap: 0.25rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .place svg { flex: none; width: 13px; height: 13px; }
  .file { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .line { width: 10rem; height: 0.9rem; margin-top: 0.25rem; border-radius: 0.5rem; background: var(--color-surface-2); }
  .line.short { width: 7rem; height: 0.7rem; }

  .actions { display: flex; justify-content: center; align-items: flex-start; gap: 1.75rem; }
  .action {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    min-width: 4.5rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-muted);
    font: inherit;
    font-size: 0.75rem;
    font-weight: 600;
    cursor: pointer;
    touch-action: manipulation;
  }
  .disc {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    border-radius: 50%;
    border: 2px solid color-mix(in srgb, currentColor 45%, transparent);
    background: color-mix(in srgb, currentColor 12%, var(--color-bg));
    transition: transform 0.12s ease, opacity 0.2s;
  }
  .disc svg { width: 28px; height: 28px; stroke-width: 2; }
  .trash .disc { color: var(--color-trash); }
  .keep .disc { color: var(--color-keep); }
  .undo .disc { width: 48px; height: 48px; margin: 8px 0; color: var(--color-accent); }
  .undo .disc svg { width: 22px; height: 22px; }
  .action:active:not(:disabled) .disc { transform: scale(0.9); }
  @media (hover: hover) {
    .action:hover:not(:disabled) .disc { transform: scale(1.06); }
  }
  .action:disabled { cursor: default; }
  .action:disabled .disc, .action.blocked .disc { opacity: 0.35; }
  .action:focus-visible { outline: none; }
  .action:focus-visible .disc { outline: 2px solid var(--color-accent); outline-offset: 3px; }
  :global(html:not([data-keyboard])) .action:focus-visible .disc { outline: none; }

  /* niskie ekrany: mniejsze przyciski */
  @media (max-height: 700px) {
    .disc { width: 56px; height: 56px; }
    .undo .disc { width: 44px; height: 44px; margin: 6px 0; }
    .caption { display: none; }
    .meta { height: 2.6rem; }
    .date { font-size: 1rem; }
  }

  /* telefon poziomo: karta po lewej, opis i przyciski z boku */
  @media (orientation: landscape) and (max-height: 540px) {
    .deck { flex-direction: row; gap: 0.75rem; padding-inline: 0.75rem; }
    .side { width: 13.5rem; justify-content: center; gap: 1rem; }
    .meta { height: auto; min-height: 3rem; }
    .detail { flex-direction: column; align-items: center; gap: 0.1rem; }
    .place, .file { max-width: 100%; }
    .actions { gap: 0.25rem; justify-content: space-between; }
    .action { min-width: 0; flex: 1; }
    .caption { display: inline; }
    .card, .skeleton, .status { inset: 0 0 18px 0; }
  }
</style>
