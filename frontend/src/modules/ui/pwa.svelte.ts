// Rejestracja service workera i aktualizacje, tak żeby nikt nie utknął na starej wersji:
// nowa wersja czekająca przy starcie (lub zanim ktoś czegoś dotknął) włącza się sama,
// później pokazujemy baner z przyciskiem „Odśwież”.
export const pwa = $state({ updateReady: false });

let waiting: ServiceWorker | null = null;
let requested = false;

export function applyUpdate(): void {
  if (!waiting) return;
  requested = true;
  waiting.postMessage({ type: 'SKIP_WAITING' });
  setTimeout(() => location.reload(), 4000); // gdyby zdarzenie przejęcia nie nadeszło
}

export async function registerServiceWorker(mayReload: () => boolean = () => true): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  let touched = false;
  const touch = () => (touched = true);
  addEventListener('pointerdown', touch, { once: true, capture: true });
  addEventListener('keydown', touch, { once: true, capture: true });
  sw.addEventListener('controllerchange', () => {
    if (!requested) return;
    requested = false;
    location.reload();
  });

  const offer = (worker: ServiceWorker) => {
    if (!sw.controller) return; // pierwsza instalacja, nie ma czego zastępować
    waiting = worker;
    if (!touched && mayReload()) applyUpdate();
    else pwa.updateReady = true;
  };

  try {
    const registration = await sw.register('/sw.js', { updateViaCache: 'none' });
    const watch = (worker: ServiceWorker | null) => {
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed') offer(worker);
      });
    };
    if (registration.waiting) offer(registration.waiting);
    watch(registration.installing);
    registration.addEventListener('updatefound', () => watch(registration.installing));
    const check = () => void registration.update().catch(() => {});
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
    setInterval(check, 60 * 60 * 1000);
  } catch {
    // np. niezaufany certyfikat – aplikacja działa dalej bez SW
  }
}
