/** Trzyma pobrane i zdekodowane obrazy następnych kart. */
export function createPreloader(make: () => HTMLImageElement = () => new Image()) {
  const cache = new Map<string, HTMLImageElement>();
  return {
    set(urls: string[]) {
      const wanted = new Set(urls);
      for (const [url] of cache) if (!wanted.has(url)) cache.delete(url);
      for (const url of urls) {
        if (cache.has(url)) continue;
        const img = make();
        img.decoding = 'async';
        img.src = url;
        img.decode?.().catch(() => cache.delete(url));
        cache.set(url, img);
      }
    },
    size: () => cache.size,
  };
}
