#!/usr/bin/env node
/** Rebuilds every platform's app icon in src-tauri/icons/ from web/icon.svg. */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tauri = join(ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
execFileSync(process.execPath, [tauri, 'icon', join(ROOT, 'web', 'icon.svg')], { cwd: ROOT, stdio: 'inherit' });
// Desktop only: drop the phone sets the CLI also writes.
for (const dir of ['android', 'ios']) rmSync(join(ROOT, 'src-tauri', 'icons', dir), { recursive: true, force: true });
