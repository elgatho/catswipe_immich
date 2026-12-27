<script lang="ts" module>
  // Kreskowe ikony 24×24 (własne, proste kształty).
  const PATHS = {
    alert: 'M12 4 2.8 19.5h18.4L12 4Zm0 6v4.5m0 2.8v.1',
    back: 'M15 5l-7 7 7 7',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    chevron: 'M7 10l5 5 5-5',
    close: 'M6 6l12 12M18 6 6 18',
    eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.500 12 18.500 2.500 12 2.500 12Zm9.500-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
    eyeOff: 'M4 4l16 16M10 5.700a9 9 0 0 1 2-.2c6 0 9.500 6.500 9.500 6.500a16 16 0 0 1-3 3.800M6.200 7.600A16 16 0 0 0 2.500 12S6 18.500 12 18.500c1.500 0 2.800-.4 4-1M10 10a3 3 0 0 0 4 4',
    left: 'M20 12H5m0 0 6-6m-6 6 6 6',
    logout: 'M10 4H5v16h5m3-12 4 4-4 4m4-4H9',
    plus: 'M12 5v14M5 12h14',
    reset: 'M4 12a8 8 0 1 0 2.500-5.800M4 4v4.500h4.500',
    right: 'M4 12h15m0 0-6-6m6 6-6 6',
    server: 'M4 5h16v6H4zM4 13h16v6H4zM7.500 8h.1M7.500 16h.1',
    trash: 'M4 7h16M9 7V4.500h6V7m-8.500 0 1 13h9l1-13M10 11v5m4-5v5',
    wifiOff: 'M3 3l18 18M2.500 9a15 15 0 0 1 4-2.500m4-1.400A15 15 0 0 1 21.500 9M5.500 12.500a10 10 0 0 1 4-2.200m5 .2a10 10 0 0 1 4 2M9 16a5 5 0 0 1 6 0m-3 3.500v.1',
  };
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name, size = 22 }: { name: IconName; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="shrink-0">
  <path d={PATHS[name]} />
</svg>
