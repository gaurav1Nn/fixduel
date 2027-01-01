import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// The coordinator supplies the same scenarios to each worker and later to
// candidate verification. Never return logs, customer identifiers or exceptions.
const [root, encoded] = process.argv.slice(2);
const load = path => import(pathToFileURL(join(root, path)).href);

async function pricing({kind, mills, quantity}) {
  const charge = kind === 'receipt' ? mills / 1000 : (await load('src/price.mjs')).total(mills / 1000, quantity);
  const label = kind === 'charge' ? null : (await load('src/receipt.mjs')).label(charge);
  return {
    charge: Number.isFinite(charge) ? charge : null,
    label: typeof label === 'string' && /^USD -?\d{1,12}(?:\.\d{1,12})?$/.test(label) ? label : null,
  };
}

function occupied(service, id) {
  const state = service.state(), rows = state.bookings.filter(row => row.active === 1);
  return state.capacity === 1 && state.available === 0 && state.active === 1
    && id != null && rows.length === 1 && rows[0].id === id;
}

async function booking({kind, count}) {
  const {BookingService} = await load('booking.mjs');
  const service = new BookingService(':memory:');
  const group = async task => {
    // Settle every operation before the next state read or closing the database.
    const rows = await Promise.allSettled(Array.from({length: count}, async (_, i) => task(i)));
    return rows.map(row => {
      if (row.status !== 'fulfilled' || !Number.isInteger(row.value?.status)) throw new Error();
      return row.value;
    });
  };
  const observe = (id, replies, sameIdentity = true) => {
    const {active, available} = service.state();
    return {active, available, valid: sameIdentity && occupied(service, id), statuses: replies.map(r => r.status).sort()};
  };
  try {
    if (kind === 'race') {
      const replies = await group(i => service.reserve('user-' + i, 'request-' + i));
      return observe(replies.find(row => row.status === 201)?.booking?.id, replies);
    }
    if (kind === 'retry') {
      const replies = await group(() => service.reserve('owner', 'original'));
      const id = replies[0]?.booking?.id;
      return observe(id, replies, replies.every(r => r.booking?.id === id));
    }
    const first = await service.reserve('owner', 'original'), id = first.booking?.id;
    if (first.status !== 201 || !occupied(service, id)) throw new Error();
    if (kind === 'ownership') {
      const replies = await group(i => service.cancel('other-' + i, id));
      return observe(id, replies);
    }
    if (kind !== 'rebook') throw new Error();
    const cancelled = await service.cancel('owner', id);
    const second = await service.reserve('new-owner', 'replacement');
    const replacement = second.booking?.id;
    if (cancelled.status !== 200 || second.status !== 201 || !occupied(service, replacement)) throw new Error();
    const replies = await group(() => service.cancel('owner', id));
    return observe(replacement, replies);
  } finally {
    service.db.close();
  }
}

const results = [];
for (const input of JSON.parse(encoded)) {
  try {
    results.push({id: input.id, ...await ('mills' in input ? pricing(input) : booking(input))});
  } catch {
    results.push({id: input.id, incomplete: true});
  }
}
process.stdout.write(JSON.stringify(results));
