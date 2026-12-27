// Źródło ikon: generuje public/icon.svg i PNG-i PWA. Uruchom: node scripts/make-icons.mjs
// (sharp bierzemy z backendu, żeby nie dodawać zależności frontendu)
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from '../../backend/node_modules/sharp/dist/index.mjs';

const out = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url));

// wachlarz trzech kart: czerwona odrzucana w lewo, zielona zostawiana w prawo, kot w środku
const art = `
  <rect x="106" y="138" width="196" height="256" rx="30" fill="#fb6a6a" transform="rotate(-17 204 266)"/>
  <rect x="210" y="138" width="196" height="256" rx="30" fill="#34d399" transform="rotate(17 308 266)"/>
  <path d="M146 160V52q0-17 15-9l88 65Z M366 160V52q0-17-15-9l-88 65Z" fill="#f4f6fb" stroke="#171b33" stroke-width="10" stroke-linejoin="round"/>
  <rect x="139" y="103" width="234" height="306" rx="36" fill="#f4f6fb" stroke="#171b33" stroke-width="10"/>
  <path d="M164 96V68l39 28Z M348 96V68l-39 28Z" fill="#fb6a6a" stroke="#fb6a6a" stroke-width="6" stroke-linejoin="round"/>
  <rect x="159" y="123" width="194" height="222" rx="22" fill="url(#sky)"/>
  <ellipse cx="213" cy="214" rx="17" ry="24" fill="#232a55"/>
  <ellipse cx="299" cy="214" rx="17" ry="24" fill="#232a55"/>
  <path d="M241 258h30q7 0 2 6l-13 14q-4 4-8 0l-13-14q-5-6 2-6Z" fill="#fb6a6a"/>
  <path d="M256 280q-4 22-30 16M256 280q4 22 30 16M196 266l-52-10M196 290l-52 12M316 266l52-10M316 290l52 12" fill="none" stroke="#232a55" stroke-width="9" stroke-linecap="round"/>
  <path d="M256 357c-19-12-28-22-28-33a15 15 0 0 1 28-8 15 15 0 0 1 28 8c0 11-9 21-28 33Z" fill="#fb6a6a" transform="translate(0 16)"/>`;

const svg = ({ radius, scale = 1 }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4453b8"/><stop offset="1" stop-color="#171b33"/></linearGradient>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b7cf0"/><stop offset="1" stop-color="#c4b5fd"/></linearGradient>
</defs>
<rect width="512" height="512" rx="${radius}" fill="url(#bg)"/>
<g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${art}
</g>
</svg>
`;

const png = (source, size, name) =>
  sharp(Buffer.from(source), { density: 288 }).resize(size, size).png({ compressionLevel: 9 }).toFile(out(name));

const rounded = svg({ radius: 112, scale: 1.06 });
writeFileSync(out('icon.svg'), rounded);
await png(rounded, 192, 'pwa-192.png');
await png(rounded, 512, 'pwa-512.png');
// iOS sam zaokrągla rogi; maskable: treść w bezpiecznej strefie (koło 80%)
await png(svg({ radius: 0 }), 180, 'apple-touch-icon.png');
await png(svg({ radius: 0, scale: 0.86 }), 512, 'pwa-maskable-512.png');
console.log('ikony wygenerowane');
