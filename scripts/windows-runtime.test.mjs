/* SPDX-License-Identifier: MPL-2.0 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';

test('Windows ZIP runtime serves a confined viewer and validates no-git bundles with spaces', t => {
  const local = resolve('.venv-sustainability/Scripts/python.exe');
  const python = process.env.PYTHON || (existsSync(local) ? local : 'python3');
  const probe = spawnSync(python, ['--version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return t.skip('Python 3 is required for the Windows runtime integration test.');
  const result = spawnSync(python, [resolve('scripts/windows_runtime_tests.py')], { encoding: 'utf8', timeout: 20000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
