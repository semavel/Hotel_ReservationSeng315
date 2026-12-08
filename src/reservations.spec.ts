import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ReservationsService } from './reservations';
import { AuthUser } from './auth';

const day = (n: number) => new Date(Date.now() + n * 86_400_000);
const guest: AuthUser = { id: 1, email: 'guest@example.com', name: 'Guest', role: 'GUEST' };
const other: AuthUser = { id: 2, email: 'other@example.com', name: 'Other', role: 'GUEST' };
const admin: AuthUser = { id: 9, email: 'admin@example.com', name: 'Admin', role: 'ADMIN' };

function setup(opts: { clash?: number; reservation?: any } = {}) {
  const tx = {
    reservation: {
      count: jest.fn().mockResolvedValue(opts.clash ?? 0),
      create: jest.fn().mockResolvedValue({ id: 7, status: 'PENDING' }),
    },
  };
  const prisma: any = {
    room: { findUnique: jest.fn().mockResolvedValue({ id: 1 }) },
    reservation: {
      findUnique: jest.fn().mockResolvedValue(opts.reservation),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ id: 5, status: 'CANCELLED' }),
    },
    $transaction: jest.fn((fn: any) => fn(tx)),
  };
  const events = { publish: jest.fn() };
  return { service: new ReservationsService(prisma, events as any), prisma, events, tx };
}

const dto = (over: any = {}) => ({ roomId: 1, checkIn: day(2), checkOut: day(4), ...over });
const owned = (status = 'CONFIRMED') => ({ id: 5, roomId: 1, customerId: 1, status, customer: {}, room: {} });

describe('ReservationsService.create', () => {
  it('creates a PENDING reservation for the signed-in user and publishes reservation.created', async () => {
    const { service, events, tx } = setup();
    await expect(service.create(dto(), guest.id)).resolves.toMatchObject({ id: 7 });
    expect(tx.reservation.create.mock.calls[0][0].data).toMatchObject({ customerId: 1, roomId: 1, status: 'PENDING' });
    expect(events.publish).toHaveBeenCalledWith('reservation.created', { reservationId: 7 });
  });

  it('rejects an already-booked room with 409 and publishes nothing', async () => {
    const { service, events } = setup({ clash: 1 });
    await expect(service.create(dto(), 1)).rejects.toBeInstanceOf(ConflictException);
    expect(events.publish).not.toHaveBeenCalled();
  });

  it('maps a serialization failure (P2034) to 409', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockRejectedValue({ code: 'P2034' });
    await expect(service.create(dto(), 1)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects checkOut <= checkIn and past check-ins with 400', async () => {
    const { service } = setup();
    await expect(service.create(dto({ checkOut: day(1) }), 1)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create(dto({ checkIn: day(-3), checkOut: day(-1) }), 1)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns 404 for an unknown room', async () => {
    const { service, prisma } = setup();
    prisma.room.findUnique.mockResolvedValue(null);
    await expect(service.create(dto(), 1)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('ReservationsService.findMine / findOne', () => {
  it('lists only the signed-in user’s reservations', async () => {
    const { service, prisma } = setup();
    await service.findMine(1);
    expect(prisma.reservation.findMany.mock.calls[0][0].where).toEqual({ customerId: 1 });
  });

  it('lets the owner and admin view a reservation, but not another guest', async () => {
    const { service } = setup({ reservation: owned() });
    await expect(service.findOne(5, guest)).resolves.toBeDefined();
    await expect(service.findOne(5, admin)).resolves.toBeDefined();
    await expect(service.findOne(5, other)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ReservationsService.cancel', () => {
  it('lets the owning guest cancel and publishes the event', async () => {
    const { service, events } = setup({ reservation: owned() });
    await service.cancel(5, guest);
    expect(events.publish).toHaveBeenCalledWith('reservation.cancelled', { reservationId: 5, roomId: 1 });
  });

  it("forbids cancelling someone else's reservation", async () => {
    const { service, prisma, events } = setup({ reservation: owned() });
    await expect(service.cancel(5, other)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.reservation.update).not.toHaveBeenCalled();
    expect(events.publish).not.toHaveBeenCalled();
  });

  it('lets an admin cancel any reservation', async () => {
    const { service, prisma } = setup({ reservation: owned() });
    await service.cancel(5, admin);
    expect(prisma.reservation.update).toHaveBeenCalled();
  });

  it('rejects cancelling twice and unknown ids', async () => {
    await expect(setup({ reservation: owned('CANCELLED') }).service.cancel(5, guest)).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({ reservation: null }).service.cancel(9, guest)).rejects.toBeInstanceOf(NotFoundException);
  });
});
