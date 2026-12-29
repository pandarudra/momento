#!/usr/bin/env node
/** Rebuilds every platform's app icon from src-tauri/app-icon.png. The logo inside the app is `brand` in web/js/utils/icons.js. */
import { execFileSync } from 'node:child_process';
import { copyFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tauri = join(ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
execFileSync(process.execPath, [tauri, 'icon', join(ROOT, 'src-tauri', 'app-icon.png')], { cwd: ROOT, stdio: 'inherit' });
// Desktop only: drop the phone sets the CLI also writes.
for (const dir of ['android', 'ios']) rmSync(join(ROOT, 'src-tauri', 'icons', dir), { recursive: true, force: true });
copyFileSync(join(ROOT, 'src-tauri', 'icons', '128x128@2x.png'), join(ROOT, 'web', 'icon.png'));
