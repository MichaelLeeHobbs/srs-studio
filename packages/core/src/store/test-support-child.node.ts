// Run by items.node.test.ts in separate Node processes to race real writers against each other.
// Usage: <root> <startAtEpochMs> same <id> | <root> <startAtEpochMs> allocate <count>
import { setTimeout as delay } from 'node:timers/promises';

import { IdAllocator } from '../ids/allocator.node.js';
import { isSrsError } from '../shared/errors.js';
import { createItem } from './items.node.js';
import { config, requirement } from './test-support.node.js';

const [root = '', startAt = '0', mode = '', arg = ''] = process.argv.slice(2);

// A shared start time, so both processes reach the file system together.
await delay(Math.max(0, Number(startAt) - Date.now()));

if (mode === 'same') {
  const item = requirement(arg);
  try {
    await createItem(root, item);
    process.stdout.write(JSON.stringify({ won: true, uid: item.uid }));
  } catch (error) {
    if (!isSrsError(error, 'item-exists')) throw error;
    process.stdout.write(JSON.stringify({ won: false, uid: item.uid }));
  }
} else {
  const allocator = await IdAllocator.open(root, config);
  const created: { id: string; uid: string }[] = [];
  for (let i = 0; i < Number(arg); i++) {
    const result = await allocator.create({ area: 'ACCT', sub: 'MSET' }, (id) => requirement(id));
    created.push({ id: result.id, uid: result.item.uid });
  }
  await allocator.close();
  process.stdout.write(JSON.stringify(created));
}
