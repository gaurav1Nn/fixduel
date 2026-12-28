import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Invoked from frozen, coordinator-owned bytes. The owner-approved scenarios
// contain inputs only. These checks determine the expected behavior independently.
const [root, encoded] = process.argv.slice(2);
const scenarios = JSON.parse(encoded);
const load = path => import(pathToFileURL(join(root, path)).href);

async function pricing({kind, cents, quantity}) {
  const charge = kind === 'charge';
  const expected = charge ? cents * quantity / 100 : 'USD ' + (cents / 100);
  const observed = charge
    ? (await load('src/price.mjs')).total(cents / 100, quantity)
    : (await load('src/receipt.mjs')).label(cents / 100);
  const display = typeof expected === typeof observed ? observed : 'an invalid ' + typeof observed;
  return {passed: observed === expected, detail: 'Expected ' + expected + ', observed ' + display};
}

function matchesState(state, expected, id) {
  const active = state.bookings.filter(row => row.active === 1);
  return state.capacity === 1 && state.active === expected && state.available === 1 - expected
    && active.length === expected && (!expected || (id != null && active[0].id === id));
}

async function booking({kind, count}) {
  const {BookingService} = await load('booking.mjs');
  const service = new BookingService(':memory:');
  try {
    const cancel = kind === 'cancel';
    const seat = cancel ? await service.reserve('owner', 'original') : undefined;
    if (cancel && (seat.status !== 201 || !matchesState(service.state(), 1, seat.booking?.id))) {
      return {passed:false, detail:'Could not establish one active booking before cancellation.'};
    }
    // Wait for every operation, including failing ones, before reading or closing the database.
    const results = await Promise.allSettled(Array.from({length:count}, async (_, i) => {
      if (cancel) return service.cancel('owner', seat.booking.id);
      if (kind === 'retry') return service.reserve('owner', 'same');
      return service.reserve('user-' + i, 'request-' + i);
    }));
    const replies = results.map(result => result.status === 'fulfilled' ? result.value : null);
    const statuses = replies.map(reply => Number.isInteger(reply?.status) ? reply.status : 'error');
    const state = service.state();
    const detail = 'Observed ' + state.active + ' active, ' + state.available + ' available, capacity '
      + state.capacity + '. Responses: ' + statuses.join(', ') + '.';
    if (cancel) {
      const valid = statuses.includes(200) && statuses.every(status => status === 200 || status === 404 || status === 409);
      return {passed:valid && matchesState(state, 0), detail:'Expected one restored seat. ' + detail};
    }
    if (kind === 'retry') {
      const id = replies[0]?.booking?.id;
      const same = replies.every(reply => [200,201].includes(reply?.status) && reply.booking?.id === id);
      return {
        passed:same && matchesState(state, 1, id),
        detail:'Expected one persisted booking shared by all retries. ' + detail
          + (same ? '' : ' Retries did not return the same booking.'),
      };
    }
    const winner = replies.find(reply => reply?.status === 201);
    const single = statuses.filter(code => code === 201).length === 1
      && statuses.filter(code => code === 409).length === count - 1;
    return {
      passed:single && matchesState(state, 1, winner?.booking?.id),
      detail:'Expected one reservation and ' + (count - 1) + ' conflicts. ' + detail,
    };
  } finally {
    service.db.close();
  }
}

const observations = [];
for (const scenario of scenarios) {
  try {
    const run = scenario.kind === 'charge' || scenario.kind === 'receipt' ? pricing : booking;
    const {passed, detail} = await run(scenario);
    observations.push({passed, detail:detail.slice(0,400)});
  } catch {
    observations.push({passed:false, detail:'The application could not complete this scenario.'});
  }
}
process.stdout.write(JSON.stringify(observations));
