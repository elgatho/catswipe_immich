// Obwódka fokusu tylko przy obsłudze klawiaturą. `:focus-visible` nie wystarcza: po dotknięciu
// przeglądarka rysuje ją przy fokusie ustawianym z kodu (otwarcie i zamknięcie okna).

/** Czy ten klawisz oznacza nawigację klawiaturą (pisanie na klawiaturze ekranowej nią nie jest). */
export function isKeyboardNavigation(key: string, typing: boolean): boolean {
  if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') return false;
  return !typing || key === 'Tab' || key === 'Escape';
}

/** Ustawia `data-keyboard` na <html>; styl w app.css chowa obwódkę bez niego. */
export function trackModality(): void {
  const root = document.documentElement;
  document.addEventListener('keydown', (e) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (isKeyboardNavigation(e.key, typing)) root.dataset.keyboard = '';
  }, true);
  document.addEventListener('pointerdown', () => delete root.dataset.keyboard, true);
}
