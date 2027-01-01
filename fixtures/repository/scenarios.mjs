import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Invoked from frozen, coordinator-owned bytes. The owner-approved scenarios
// contain inputs only. These checks determine the expected behavior independently.
const [root, encoded] = process.argv.slice(2);
const scenarios = JSON.parse(encoded);
const load = path => import(pathToFileURL(join(root, path)).href);

async function pricing({kind, cents, mills, quantity}) {
  if (mills !== undefined) {
    // Match the investigation oracle. Multiply in thousandths of a dollar
    // before rounding once to cents. The receipt gets the actual charge.
    const expected = Math.round(mills * quantity / 10) / 100;
    const observed = (await load('src/price.mjs')).total(mills / 1000, quantity);
    const total = Number.isFinite(observed) ? observed : 'an invalid charge';
    const detail = 'Expected $' + expected.toFixed(2) + ', observed ' + total + '.';
    if (kind === 'charge') return {passed: observed === expected, detail};
    const label = (await load('src/receipt.mjs')).label(observed);
    const display = typeof label === 'string' && /^USD -?\d{1,12}(?:\.\d{1,12})?$/.test(label) ? label : 'an invalid amount';
    return {
      passed: observed === expected && label === 'USD ' + expected,
      detail: detail + ' Expected receipt USD ' + expected + ', observed ' + display + '.',
    };
  }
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
    const cancel = kind === 'cancel', ownership = kind === 'ownership', rebook = kind === 'rebook';
    const seat = cancel || ownership || rebook ? await service.reserve('owner', 'original') : undefined;
    if (seat && (seat.status !== 201 || !matchesState(service.state(), 1, seat.booking?.id))) {
      if (!cancel) throw new Error();
      return {passed:false, detail:'Could not establish one active booking before cancellation.'};
    }
    let expectedId = seat?.booking?.id;
    if (rebook) {
      const cancelled = await service.cancel('owner', expectedId);
      const replacement = await service.reserve('new-owner', 'replacement');
      expectedId = replacement.booking?.id;
      if (cancelled.status !== 200 || replacement.status !== 201 || !matchesState(service.state(), 1, expectedId)) throw new Error();
    }
    // Wait for every operation, including failing ones, before reading or closing the database.
    const results = await Promise.allSettled(Array.from({length:count}, async (_, i) => {
      if (ownership) return service.cancel('other-' + i, seat.booking.id);
      if (cancel || rebook) return service.cancel('owner', seat.booking.id);
      if (kind === 'retry') return service.reserve('owner', 'same');
      return service.reserve('user-' + i, 'request-' + i);
    }));
    const replies = results.map(result => result.status === 'fulfilled' ? result.value : null);
    const statuses = replies.map(reply => Number.isInteger(reply?.status) ? reply.status : 'error');
    const state = service.state();
    const detail = 'Observed ' + state.active + ' active, ' + state.available + ' available, capacity '
      + state.capacity + '. Responses: ' + statuses.join(', ') + '.';
    if (ownership || rebook) {
      if (statuses.some(status => status === 'error' || status < 100 || status > 599)
        || !Number.isSafeInteger(state.active) || !Number.isSafeInteger(state.available)) throw new Error();
      const valid = statuses.every(status => ownership ? status === 403 : [200,404,409].includes(status));
      const rule = ownership ? 'all cancellations to be denied' : 'the replacement booking to stay active';
      const occupied = matchesState(state, 1, expectedId);
      return {
        passed: valid && occupied,
        detail: 'Expected ' + rule + '. ' + detail + (occupied ? '' : ' The active booking did not match the expected reservation.'),
      };
    }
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
    const run = 'mills' in scenario || 'cents' in scenario ? pricing : booking;
    const {passed, detail} = await run(scenario);
    observations.push({passed, detail:detail.slice(0,400)});
  } catch {
    // Invalid setup or missing evidence from a hunt is inconclusive. It
    // cannot establish a repeated bug on the changed branch.
    if ('mills' in scenario || scenario.kind === 'ownership' || scenario.kind === 'rebook') throw new Error('Incomplete investigation replay.');
    observations.push({passed:false, detail:'The application could not complete this scenario.'});
  }
}
process.stdout.write(JSON.stringify(observations));
