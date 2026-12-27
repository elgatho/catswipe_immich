// Writes .br and .gz next to the text files of the built frontend; @fastify/static
// (preCompressed) picks them by Accept-Encoding. Usage: node precompress.mjs <dir>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const TEXT = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.webmanifest', '.txt', '.map']);

const root = process.argv[2];
if (!root) throw new Error('usage: node precompress.mjs <dir>');

for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !TEXT.has(path.extname(entry.name))) continue;
  const file = path.join(entry.parentPath, entry.name);
  const data = fs.readFileSync(file);
  const variants = {
    br: zlib.brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }),
    gz: zlib.gzipSync(data, { level: 9 }),
  };
  // a variant that is not smaller is skipped: the original gets served instead
  for (const [ext, packed] of Object.entries(variants)) {
    if (packed.length < data.length) fs.writeFileSync(`${file}.${ext}`, packed);
  }
}
