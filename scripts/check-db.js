// Prints what is actually stored in PostgreSQL (never prints password hashes).  Usage: npm run check-db
require('dotenv/config');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const d = (x) => x.toISOString().slice(0, 10);

(async () => {
  const customers = await prisma.customer.findMany({ select: { id: true, name: true, email: true, role: true }, orderBy: { id: 'asc' } });
  console.log(`\nCustomer table (${customers.length} rows)`); console.table(customers);

  const rooms = await prisma.room.findMany({ orderBy: { id: 'asc' } });
  console.log(`Room table (${rooms.length} rows)`); console.table(rooms);

  const res = await prisma.reservation.findMany({ include: { customer: true, room: true }, orderBy: { id: 'asc' } });
  console.log(`Reservation table (${res.length} rows)`);
  console.table(res.map((r) => ({ id: r.id, guestEmail: r.customer.email, room: r.room.name, checkIn: d(r.checkIn), checkOut: d(r.checkOut), status: r.status })));

  const events = await prisma.eventLog.findMany({ orderBy: { id: 'desc' }, take: 10 });
  console.log('Last 10 EventLog rows (written by the RabbitMQ consumer)');
  console.table(events.map((e) => ({ id: e.id, event: e.event, payload: JSON.stringify(e.payload) })));
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
