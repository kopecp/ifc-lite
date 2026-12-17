/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Archive, Repository } from './storage';

test('a project survives a portable roundtrip and an interrupted write without losing its previous revision', async () => {
  const files = new Archive(), repo = new Repository(files);
  const hash = await repo.put(new Blob(['wall axes']));
  const first = await repo.publish({ hash }, null);
  const second = await repo.publish({ updated: true }, first);
  await assert.rejects(repo.publish({ stale: true }, first), /Another revision/);
  const copy = new Repository(await Archive.open(await files.zip()));
  assert.equal(await copy.head(), second);
  assert.equal(await copy.head(true), first);
  assert.equal(await (await copy.get((await copy.revision(first)).hash)).text(), 'wall axes');
  await files.write('objects/' + hash, new Blob(['wall axis']));
  await assert.rejects(repo.get(hash), /damaged/);
  await assert.rejects(repo.get('../bad'), /identifier/);
  await files.write('project.ifclite.json', new Blob(['truncated']));
  await assert.rejects(repo.head());
  assert.equal(await repo.head(true), first);
});
