#!/usr/bin/env node
/**
 * Copies web/ into dist-desktop/ for Tauri. Songs are never bundled: the desktop app reads
 * them from disk, and an installer should not carry whatever music the builder happens to own.
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB_DIR = join(ROOT, 'web');
const DIST_DIR = join(ROOT, 'dist-desktop');

rmSync(DIST_DIR, { recursive: true, force: true });
mkdirSync(join(DIST_DIR, 'data'), { recursive: true });

// Windows have no tab to show icon.png in; the app's own icons are in src-tauri/icons.
cpSync(WEB_DIR, DIST_DIR, { recursive: true, filter: (file) => !file.endsWith('icon.png') });
writeFileSync(join(DIST_DIR, 'data', 'library-manifest.json'), '{ "tracks": [] }\n');

console.log(`Prepared ${DIST_DIR} for Tauri.`);
