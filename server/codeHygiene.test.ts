/**
 * Keeps debug output out of shipped code: no console.log / console.debug /
 * console.trace / console.table and no `debugger` in src/, server/, shared/ or
 * api/. Error logging (console.error / console.warn) is fine. Tests and the
 * local dev entry point (server.ts at the repo root) are not checked.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOTS = ['src', 'server', 'shared', 'api'];
const DEBUG = /\bconsole\.(log|debug|trace|table)\s*\(|^\s*debugger\s*;?\s*$/m;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'testing' || name === '__snapshots__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('shipped code has no debug output', () => {
  it('no console.log / console.debug / debugger', () => {
    const offenders = ROOTS.flatMap(sourceFiles).filter((f) => DEBUG.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
