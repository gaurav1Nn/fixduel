import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

// Deliberately buggy demonstration fixture. The external acceptance suite is
// maintained by Proof and is never included in a repair worker's writable files.
export class BookingService {
  constructor(path = 'bookings.sqlite') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,user TEXT NOT NULL,request_key TEXT NOT NULL,active INTEGER NOT NULL);');
  }
  state() {
    const bookings = this.db.prepare('SELECT id,user,request_key,active FROM bookings').all();
    const active = bookings.filter(b => b.active === 1);
    return { capacity: 1, available: 1 - active.length, active: active.length, bookings };
  }
  reset() { this.db.exec('DELETE FROM bookings'); }
  async reserve(user, key) {
    const existing = this.db.prepare('SELECT * FROM bookings WHERE request_key=?').get(key);
    if (existing) return { status: 200, booking: existing };
    if (this.state().available <= 0) return { status: 409, error: 'No seats available' };
    // Simulates a real async boundary between checking and allocating capacity.
    await new Promise(resolve => setTimeout(resolve, 45));
    const booking = { id: randomUUID(), user, request_key: key, active: 1 };
    this.db.prepare('INSERT INTO bookings VALUES (?,?,?,1)').run(booking.id,user,key);
    return { status: 201, booking };
  }
  async cancel(user, id) {
    const booking = this.db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
    if (!booking) return { status: 404, error: 'Booking not found' };
    if (booking.user !== user) return { status: 403, error: 'This booking belongs to another user' };
    this.db.prepare('UPDATE bookings SET active=0 WHERE id=?').run(id);
    return { status: 200, cancelled: id };
  }
}
