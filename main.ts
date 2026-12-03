// Token Launch Radar entrypoint (Node 22+, standard library only).

import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadar, parseSnapshot, renderDataScript, validateBoard } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };

function cliArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1]!;
  const prefixed = process.argv.find((item) => item.startsWith(`--${name}=`));
  return prefixed === undefined ? fallback : prefixed.slice(name.length + 3);
}

function safeChmod(target: string, mode: number): void {
  try {
    chmodSync(target, mode);
  } catch {
    // Pre-existing mount roots may not permit chmod.
  }
}

function copyTreeFiles(srcDir: string, dstDir: string): string[] {
  if (!existsSync(srcDir)) return [];
  mkdirSync(dstDir, { recursive: true });
  safeChmod(dstDir, 0o755);
  const copied: string[] = [];
  for (const entry of readdirSync(srcDir).sort()) {
    if (entry.startsWith('.')) continue;
    const srcPath = join(srcDir, entry);
    if (!statSync(srcPath).isFile()) continue;
    const dstPath = join(dstDir, entry);
    copyFileSync(srcPath, dstPath);
    safeChmod(dstPath, 0o644);
    copied.push(entry);
  }
  return copied;
}

function main(): void {
  process.umask(0o022);
  const inputArg = cliArg('input', '/input');
  const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(snapshotPath)) {
    process.stderr.write(`Snapshot not found at ${snapshotPath}\n`);
    process.exit(2);
  }

  const outDir = cliArg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  const radar = buildRadar(snapshot);
  const err = validateBoard(radar.rows, snapshot);
  if (err !== null) {
    process.stderr.write(`Gate validation failed: ${err}\n`);
    process.exit(1);
  }

  mkdirSync(outDir, { recursive: true });
  safeChmod(outDir, 0o755);

  const boardPath = join(outDir, 'board.json');
  const dataPath = join(outDir, 'data.js');
  writeFileSync(boardPath, `${JSON.stringify({ rows: radar.rows })}\n`);
  safeChmod(boardPath, 0o644);
  writeFileSync(dataPath, renderDataScript(radar));
  safeChmod(dataPath, 0o644);

  const dashFiles = copyTreeFiles(join(rootDir, 'dashboard'), join(outDir, 'dashboard'));
  const shotFiles = copyTreeFiles(join(rootDir, 'screenshots'), join(outDir, 'screenshots'));

  const dossierPath = join(outDir, 'dossier.json');
  let dossierBytes = 0;
  if (shotFiles.length >= 3) {
    const dossier = buildDossier(outDir, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: SCREENSHOT_CAPS,
      dashboard: DASHBOARD_CAPS,
    });
    dossierBytes = Buffer.byteLength(dossier, 'utf8');
    writeFileSync(dossierPath, dossier);
    safeChmod(dossierPath, 0o644);
  } else if (!process.argv.includes('--allow-no-shots')) {
    process.stderr.write(`Expected 3-4 screenshots in screenshots/, found ${shotFiles.length}\n`);
    process.exit(1);
  }

  process.stdout.write(
    `token-launch-radar: ${radar.rows.length} pre-token rows (${radar.watchlist_count} watchlist), ${dashFiles.length} dashboard files, ${shotFiles.length} screenshots, dossier=${dossierBytes}B\n`,
  );
}

main();
