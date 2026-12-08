import { ReservationConsumer } from './reservation.consumer';

function setup(updateCount = 1) {
  const prisma: any = {
    reservation: { updateMany: jest.fn().mockResolvedValue({ count: updateCount }) },
    eventLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const channel = { ack: jest.fn(), nack: jest.fn() };
  const ctx: any = { getChannelRef: () => channel, getMessage: () => ({ m: 1 }) };
  return { consumer: new ReservationConsumer(prisma), prisma, channel, ctx };
}

describe('ReservationConsumer (messaging layer)', () => {
  it('confirms a PENDING reservation, logs the event and acks', async () => {
    const { consumer, prisma, channel, ctx } = setup();
    await consumer.onCreated({ reservationId: 3 }, ctx);
    expect(prisma.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: 3, status: 'PENDING' }, data: { status: 'CONFIRMED' },
    });
    expect(prisma.eventLog.create).toHaveBeenCalledWith({ data: { event: 'reservation.confirmed', payload: { reservationId: 3 } } });
    expect(channel.ack).toHaveBeenCalled();
  });

  it('does not re-confirm a reservation that was cancelled meanwhile', async () => {
    const { consumer, prisma, channel, ctx } = setup(0);
    await consumer.onCreated({ reservationId: 3 }, ctx);
    expect(prisma.eventLog.create).not.toHaveBeenCalled();
    expect(channel.ack).toHaveBeenCalled();
  });

  it('logs availability.released on cancellation and acks', async () => {
    const { consumer, prisma, channel, ctx } = setup();
    await consumer.onCancelled({ reservationId: 3, roomId: 2 }, ctx);
    expect(prisma.eventLog.create).toHaveBeenCalledWith({ data: { event: 'availability.released', payload: { reservationId: 3, roomId: 2 } } });
    expect(channel.ack).toHaveBeenCalled();
  });

  it('nacks (no requeue) when processing fails', async () => {
    const { consumer, prisma, channel, ctx } = setup();
    prisma.reservation.updateMany.mockRejectedValue(new Error('db down'));
    await consumer.onCreated({ reservationId: 3 }, ctx);
    expect(channel.nack).toHaveBeenCalledWith({ m: 1 }, false, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });
});
