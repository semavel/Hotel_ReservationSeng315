// Inserts the hotel's rooms if the Room table is empty. Safe to run more than once.  Usage: npm run seed
require('dotenv/config');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const ROOMS = [
  { name: '101', type: 'Single', pricePerNight: 80 },
  { name: '102', type: 'Single', pricePerNight: 80 },
  { name: '201', type: 'Family', pricePerNight: 140 },
  { name: '202', type: 'Family', pricePerNight: 140 },
  { name: '301', type: 'Suite', pricePerNight: 220 },
  { name: '401', type: 'Presidential', pricePerNight: 450 },
];

(async () => {
  const existing = await prisma.room.count();
  if (existing > 0) return console.log(`Room table already has ${existing} rooms - nothing inserted.`);
  const { count } = await prisma.room.createMany({ data: ROOMS });
  console.log(`Inserted ${count} rooms.`);
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
