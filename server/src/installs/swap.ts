import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

const REPLACED = ".replaced-";

/**
 * Puts a staged folder in `target`'s place (AU-1-89). The installed folder is renamed aside
 * first, never deleted before the new one is in, so a crash leaves either folder in place and
 * `recoverSwaps` puts back one that was set aside with nothing in its place.
 */
export function swapIn(staging: string, target: string): void {
  const aside = path.join(
    path.dirname(target),
    `${REPLACED}${randomBytes(6).toString("hex")}-${path.basename(target)}`,
  );
  const had = existsSync(target);
  if (had) renameSync(target, aside);
  try {
    renameSync(staging, target);
  } catch (error) {
    if (had) renameSync(aside, target);
    throw error;
  }
  if (had) rmSync(aside, { recursive: true, force: true });
}

/**
 * Finishes swaps a crash interrupted in `root`: a folder set aside goes back when nothing took
 * its place, and is deleted otherwise; staging folders left behind are deleted.
 */
export function recoverSwaps(root: string): void {
  if (!existsSync(root)) return;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(root, entry.name);
    if (entry.name.startsWith(REPLACED)) {
      const target = path.join(root, entry.name.slice(REPLACED.length + 13));
      if (existsSync(target)) rmSync(folder, { recursive: true, force: true });
      else renameSync(folder, target);
    } else if (entry.name.startsWith(".staging-")) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
}
