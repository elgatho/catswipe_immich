// Jedno naciśnięcie = najwyżej jedna akcja. Przeglądarka „klika” przycisk z fokusem przy każdym
// powtórzeniu przytrzymanego Enter, więc powtórzenia Enter i spacji kasujemy u źródła.
export function blockRepeat(e: KeyboardEvent): void {
  if (!e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
  const target = e.target as Element | null;
  // w polach tekstowych przytrzymana spacja i nowe linie działają normalnie
  if (target?.closest?.(e.key === ' ' ? 'input, textarea, [contenteditable="true"]' : 'textarea, [contenteditable="true"]')) return;
  e.preventDefault();
}
