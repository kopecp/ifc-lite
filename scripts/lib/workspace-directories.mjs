/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { execFileSync } from 'node:child_process';

/** Ask pnpm for the exact workspace membership. Windows Corepack uses a
 * .cmd shim which execFile cannot start. Reuse the invoking JS CLI there. */
export function workspaceDirectories(root) {
  const cli = process.platform === 'win32' && /[/\\]pnpm\.[cm]?js$/i.test(process.env.npm_execpath ?? '')
    ? process.env.npm_execpath : undefined;
  const args = ['-r', 'exec', 'node', '-e', 'console.log(process.cwd())'];
  const out = execFileSync(cli ? process.execPath : 'pnpm', cli ? [cli, ...args] : args, {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  });
  return [...new Set(out.split('\n').map(line => line.trim()).filter(Boolean))];
}
