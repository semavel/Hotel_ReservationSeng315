import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable,
  NotFoundException, Param, ParseIntPipe, Patch, Post, UseGuards,
} from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { EventPublisher } from './messaging';
import { CreateReservationDto } from './dto';
import { assertValidStay } from './dates';
import { AdminGuard, AuthGuard, CurrentUser } from './auth';
import type { AuthUser } from './auth';

const ACTIVE = ['PENDING', 'CONFIRMED'] as const;
/** Never expose password hashes when a reservation is returned. */
const CUSTOMER = { select: { id: true, name: true, email: true } };

@Injectable()
export class ReservationsService {
  constructor(private prisma: PrismaService, private events: EventPublisher) {}

  async create(dto: CreateReservationDto, userId: number) {
    assertValidStay(dto.checkIn, dto.checkOut);

    const room = await this.prisma.room.findUnique({ where: { id: dto.roomId } });
    if (!room) throw new NotFoundException('Room not found');

    let reservation;
    try {
      // Serializable isolation: two concurrent requests for the same room/dates cannot both succeed.
      reservation = await this.prisma.$transaction(
        async (tx) => {
          const clash = await tx.reservation.count({
            where: {
              roomId: dto.roomId,
              status: { in: [...ACTIVE] },
              checkIn: { lt: dto.checkOut },
              checkOut: { gt: dto.checkIn },
            },
          });
          if (clash) throw new ConflictException('Room is already booked for these dates');
          return tx.reservation.create({
            data: { roomId: dto.roomId, checkIn: dto.checkIn, checkOut: dto.checkOut, customerId: userId, status: 'PENDING' },
          });
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (e: any) {
      // P2034 = write conflict / serialization failure -> someone else booked it first
      if (e?.code === 'P2034') throw new ConflictException('Room is already booked for these dates');
      throw e;
    }

    this.events.publish('reservation.created', { reservationId: reservation.id });
    return reservation;
  }

  /** Admin: every reservation. */
  findAll() {
    return this.prisma.reservation.findMany({
      include: { customer: CUSTOMER, room: true },
      orderBy: { id: 'desc' },
    });
  }

  /** Signed-in guest: only their own reservations. */
  findMine(userId: number) {
    return this.prisma.reservation.findMany({
      where: { customerId: userId },
      include: { room: true },
      orderBy: { id: 'desc' },
    });
  }

  private async load(id: number) {
    const r = await this.prisma.reservation.findUnique({
      where: { id },
      include: { customer: CUSTOMER, room: true },
    });
    if (!r) throw new NotFoundException('Reservation not found');
    return r;
  }

  /** A guest may view only their own reservation; an admin may view any. */
  async findOne(id: number, user: AuthUser) {
    const r = await this.load(id);
    if (user.role !== 'ADMIN' && r.customerId !== user.id)
      throw new ForbiddenException('You can only view your own reservations');
    return r;
  }

  /** A guest may cancel only their own reservation; an admin may cancel any. */
  async cancel(id: number, user: AuthUser) {
    const r = await this.load(id);
    if (user.role !== 'ADMIN' && r.customerId !== user.id)
      throw new ForbiddenException('You can only cancel your own reservations');
    if (r.status === 'CANCELLED') throw new BadRequestException('Already cancelled');
    const updated = await this.prisma.reservation.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
    this.events.publish('reservation.cancelled', { reservationId: id, roomId: r.roomId });
    return updated;
  }
}

@Controller('reservations')
export class ReservationsController {
  constructor(private service: ReservationsService) {}

  @Post() @UseGuards(AuthGuard)
  create(@Body() dto: CreateReservationDto, @CurrentUser() user: AuthUser) {
    return this.service.create(dto, user.id);
  }

  @Get() @UseGuards(AdminGuard)
  findAll() { return this.service.findAll(); }

  // must be declared before ':id'
  @Get('mine') @UseGuards(AuthGuard)
  mine(@CurrentUser() user: AuthUser) { return this.service.findMine(user.id); }

  @Get(':id') @UseGuards(AuthGuard)
  findOne(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.service.findOne(id, user);
  }

  @Patch(':id/cancel') @UseGuards(AuthGuard)
  cancel(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.service.cancel(id, user);
  }
}
