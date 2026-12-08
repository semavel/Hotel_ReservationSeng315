import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { CustomersController, RoomsController } from '../src/customers-rooms.controller';
import { ReservationsController, ReservationsService } from '../src/reservations';
import { AuthController, AuthService, signToken } from '../src/auth';
import { PrismaService } from '../src/prisma.service';
import { EventPublisher } from '../src/messaging';

process.env.JWT_SECRET = 'test-secret';

/** API-layer tests: real controllers, validation pipe and guards; Prisma and RabbitMQ are mocked. */
describe('REST API (e2e)', () => {
  let app: INestApplication;
  const prisma: any = {
    room: { create: jest.fn().mockResolvedValue({ id: 1 }), findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue({ id: 1 }) },
    customer: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn() },
    reservation: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), update: jest.fn(), count: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
  };
  const events = { publish: jest.fn() };
  const room = { name: 'Suite 1', type: 'Suite', pricePerNight: 120 };
  const future = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const token = (id: number, role: 'GUEST' | 'ADMIN') =>
    `Bearer ${signToken({ id, email: `u${id}@example.com`, name: `U${id}`, role })}`;
  const guest = token(1, 'GUEST');
  const otherGuest = token(2, 'GUEST');
  const admin = token(9, 'ADMIN');

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [AuthController, CustomersController, RoomsController, ReservationsController],
      providers: [ReservationsService, AuthService, { provide: PrismaService, useValue: prisma }, { provide: EventPublisher, useValue: events }],
    }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => jest.clearAllMocks());

  describe('login required', () => {
    it('401 for anonymous users on rooms, bookings and my reservations', async () => {
      await request(app.getHttpServer()).get('/rooms/availability?checkIn=2030-01-01&checkOut=2030-01-02').expect(401);
      await request(app.getHttpServer()).post('/reservations').send({ roomId: 1 }).expect(401);
      await request(app.getHttpServer()).get('/reservations/mine').expect(401);
    });
    it('register validates input (400) and login rejects bad credentials (401)', async () => {
      await request(app.getHttpServer()).post('/auth/register').send({ name: 'A', email: 'nope', password: 'short' }).expect(400);
      prisma.customer.findUnique.mockResolvedValue(null);
      await request(app.getHttpServer()).post('/auth/login').send({ email: 'a@b.co', password: 'whatever1' }).expect(401);
    });
    it('register returns a token and never the password hash', async () => {
      prisma.customer.findUnique.mockResolvedValue(null);
      prisma.customer.create.mockImplementation(async ({ data }: any) => ({ id: 5, role: 'GUEST', ...data }));
      const res = await request(app.getHttpServer()).post('/auth/register').send({ name: 'Ann', email: 'Ann@Example.com', password: 'password1' }).expect(201);
      expect(res.body.token).toBeDefined();
      expect(res.body.user).toEqual({ id: 5, name: 'Ann', email: 'ann@example.com', role: 'GUEST' });
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);
    });
  });

  describe('admin-only room creation', () => {
    it('401 anonymous, 403 for a guest, 201 for an admin', async () => {
      await request(app.getHttpServer()).post('/rooms').send(room).expect(401);
      await request(app.getHttpServer()).post('/rooms').set('Authorization', guest).send(room).expect(403);
      expect(prisma.room.create).not.toHaveBeenCalled();
      await request(app.getHttpServer()).post('/rooms').set('Authorization', admin).send(room).expect(201);
      expect(prisma.room.create).toHaveBeenCalled();
    });
    it('400 for invalid room data even as admin', () =>
      request(app.getHttpServer()).post('/rooms').set('Authorization', admin).send({ name: '', type: 'Suite', pricePerNight: -5 }).expect(400));
    it('guests cannot list all reservations or customers', async () => {
      await request(app.getHttpServer()).get('/reservations').set('Authorization', guest).expect(403);
      await request(app.getHttpServer()).get('/customers').set('Authorization', guest).expect(403);
    });
  });

  describe('double booking', () => {
    it('returns 409 with a clear message when the room is already booked', async () => {
      prisma.$transaction.mockImplementation((fn: any) => fn({ reservation: { count: jest.fn().mockResolvedValue(1), create: jest.fn() } }));
      const res = await request(app.getHttpServer()).post('/reservations').set('Authorization', guest)
        .send({ roomId: 1, checkIn: future(2), checkOut: future(4) }).expect(409);
      expect(res.body.message).toMatch(/already booked/i);
    });
    it('books for the signed-in user (a customerId in the body is ignored)', async () => {
      const create = jest.fn().mockResolvedValue({ id: 11, status: 'PENDING' });
      prisma.$transaction.mockImplementation((fn: any) => fn({ reservation: { count: jest.fn().mockResolvedValue(0), create } }));
      await request(app.getHttpServer()).post('/reservations').set('Authorization', guest)
        .send({ customerId: 99, roomId: 1, checkIn: future(2), checkOut: future(4) }).expect(201);
      expect(create.mock.calls[0][0].data.customerId).toBe(1);
      expect(events.publish).toHaveBeenCalledWith('reservation.created', { reservationId: 11 });
    });
    it('returns 400 for invalid input', () =>
      request(app.getHttpServer()).post('/reservations').set('Authorization', guest).send({ roomId: 'x' }).expect(400));
  });

  describe('past dates', () => {
    const past = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    it('availability search returns 400 for a check-in in the past', async () => {
      const res = await request(app.getHttpServer())
        .get(`/rooms/availability?checkIn=${past(3)}&checkOut=${future(2)}`).set('Authorization', guest).expect(400);
      expect(res.body.message).toMatch(/past/i);
      expect(prisma.room.findMany).not.toHaveBeenCalled();
    });
    it('booking returns 400 for a check-in in the past and never touches the database', async () => {
      const res = await request(app.getHttpServer()).post('/reservations').set('Authorization', guest)
        .send({ roomId: 1, checkIn: past(3), checkOut: past(1) }).expect(400);
      expect(res.body.message).toMatch(/past/i);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
    it('availability search still works for future dates', () =>
      request(app.getHttpServer()).get(`/rooms/availability?checkIn=${future(2)}&checkOut=${future(4)}`).set('Authorization', guest).expect(200));
  });

  describe('rooms list', () => {
    it('returns rooms with live booking state and no guest details', async () => {
      prisma.room.findMany.mockResolvedValueOnce([{ id: 1, name: '101', type: 'Single', pricePerNight: 80,
        reservations: [{ id: 3, checkIn: new Date(Date.now() - 86_400_000), checkOut: new Date(Date.now() + 86_400_000), status: 'CONFIRMED' }] }]);
      const res = await request(app.getHttpServer()).get('/rooms').set('Authorization', guest).expect(200);
      expect(res.body[0]).toMatchObject({ id: 1, name: '101', bookedNow: true, upcomingBookings: 1 });
      expect(JSON.stringify(res.body)).not.toMatch(/customer|email/i);
    });
  });

  describe('guest cancellation', () => {
    const stored = { id: 5, roomId: 1, customerId: 1, status: 'CONFIRMED', customer: {}, room: {} };
    it("403 when cancelling or viewing someone else's reservation", async () => {
      prisma.reservation.findUnique.mockResolvedValue(stored);
      await request(app.getHttpServer()).patch('/reservations/5/cancel').set('Authorization', otherGuest).expect(403);
      await request(app.getHttpServer()).get('/reservations/5').set('Authorization', otherGuest).expect(403);
      expect(prisma.reservation.update).not.toHaveBeenCalled();
    });
    it('200 for the owner and publishes the cancellation event', async () => {
      prisma.reservation.findUnique.mockResolvedValue(stored);
      prisma.reservation.update.mockResolvedValue({ ...stored, status: 'CANCELLED' });
      await request(app.getHttpServer()).patch('/reservations/5/cancel').set('Authorization', guest).expect(200);
      expect(events.publish).toHaveBeenCalledWith('reservation.cancelled', { reservationId: 5, roomId: 1 });
    });
    it('401 when not signed in', () => request(app.getHttpServer()).patch('/reservations/5/cancel').expect(401));
  });
});
