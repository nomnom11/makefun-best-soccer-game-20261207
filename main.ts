// Senja Cup hand-in script (Node 22, no dependencies).
//
// Stages the static game and its screenshots into the grader's output
// directory and writes the dossier the judge reads. The program only
// copies files that are already in this repository and builds the
// dossier from them, so running it twice writes identical bytes.

import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const repoRoot = dirname(fileURLToPath(import.meta.url));
const outputDir = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// The caps this bounty holds the entry to (from the public rules).
const ENTRY_CAPS = {
  text_max_bytes: 163_840,
  screenshots: { max: 4, max_bytes: 262_144 },
  game_max_files: 993,
  game_max_bytes: 50_331_648,
  game_path_max_bytes: 1000,
};

function countEntries(dir: string): number {
  let total = 0;
  for (const name of readdirSync(dir)) {
    total += 1;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) total += countEntries(full);
  }
  return total;
}

function makeReadable(dir: string): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      chmodSync(full, 0o755);
      makeReadable(full);
    } else {
      chmodSync(full, 0o644);
    }
  }
}

function stageDirectory(sourceName: string): number {
  const from = join(repoRoot, sourceName);
  const to = join(outputDir, sourceName);
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
  makeReadable(to);
  return countEntries(to);
}

const entryPage = join(repoRoot, 'game', 'index.html');
if (!existsSync(entryPage)) {
  throw new Error(`missing game entry page: ${entryPage}`);
}

mkdirSync(outputDir, { recursive: true });
const gameEntries = stageDirectory('game');
const shotEntries = stageDirectory('screenshots');

const dossierBytes = buildDossier(outputDir, ENTRY_CAPS);
const dossierPath = join(outputDir, 'dossier.json');
writeFileSync(dossierPath, dossierBytes);
chmodSync(dossierPath, 0o644);

// Refuse to hand in an over-cap dossier instead of shipping it silently.
if (dossierBytes.length > 1_572_864) {
  throw new Error(`dossier too large: ${dossierBytes.length} bytes (cap 1572864)`);
}

console.log(
  `staged ${gameEntries} game entries + ${shotEntries} screenshots to ${outputDir}; ` +
  `dossier ${dossierBytes.length} bytes`,
);
