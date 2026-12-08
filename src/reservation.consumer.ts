import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { PrismaService } from './prisma.service';

@Controller()
export class ReservationConsumer {
  private readonly log = new Logger(ReservationConsumer.name);

  constructor(private prisma: PrismaService) {}

  @EventPattern('reservation.created')
  async onCreated(@Payload() data: { reservationId: number }, @Ctx() context: unknown) {
    const ctx = context as RmqContext;
    const channel = ctx.getChannelRef();
    const message = ctx.getMessage();
    try {
      // Only PENDING -> CONFIRMED; never resurrect a reservation cancelled in the meantime.
      const { count } = await this.prisma.reservation.updateMany({
        where: { id: data.reservationId, status: 'PENDING' },
        data: { status: 'CONFIRMED' },
      });
      if (count > 0) {
        await this.prisma.eventLog.create({
          data: { event: 'reservation.confirmed', payload: data },
        });
      }
      channel.ack(message);
    } catch (e) {
      this.log.error(`reservation.created failed: ${(e as Error).message}`);
      channel.nack(message, false, false); // reject without requeue to avoid a poison-message loop
    }
  }

  @EventPattern('reservation.cancelled')
  async onCancelled(
    @Payload() data: { reservationId: number; roomId: number },
    @Ctx() context: unknown,
  ) {
    const ctx = context as RmqContext;
    const channel = ctx.getChannelRef();
    const message = ctx.getMessage();
    try {
      await this.prisma.eventLog.create({
        data: { event: 'availability.released', payload: data },
      });
      channel.ack(message);
    } catch (e) {
      this.log.error(`reservation.cancelled failed: ${(e as Error).message}`);
      channel.nack(message, false, false);
    }
  }
}
