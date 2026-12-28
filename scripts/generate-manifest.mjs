#!/usr/bin/env node
/**
 * Regenerates web/data/library-manifest.json from audio files inside storage/.
 * Run with: node scripts/generate-manifest.mjs
 */
import { readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { extname, join, relative, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STORAGE_DIR = join(ROOT, 'storage');
const OUT_FILE = join(ROOT, 'web', 'data', 'library-manifest.json');
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.opus', '.webm']);

function walk(dir, results = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, results);
    } else if (AUDIO_EXTS.has(extname(entry.name).toLowerCase())) {
      const relFromStorage = relative(STORAGE_DIR, full).split('\\').join('/');
      const stats = statSync(full);
      const slug = relFromStorage
        .replace(/\.[^.]+$/, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      results.push({
        id: slug,
        path: `../storage/${relFromStorage}`,
        filename: basename(full),
        folder: dirname(relFromStorage) === '.' ? '' : dirname(relFromStorage),
        addedAt: Math.round(stats.mtimeMs),
      });
    }
  }
  return results;
}

const tracks = walk(STORAGE_DIR).sort((a, b) => a.filename.localeCompare(b.filename));
mkdirSync(dirname(OUT_FILE), { recursive: true });
writeFileSync(
  OUT_FILE,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      source: '../storage',
      tracks,
    },
    null,
    2
  ) + '\n'
);
console.log(`Generated ${OUT_FILE} with ${tracks.length} track(s).`);
