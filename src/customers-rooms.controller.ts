import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { CreateRoomDto } from './dto';
import { AdminGuard, AuthGuard } from './auth';
import { assertValidStay, startOfTodayUtc } from './dates';

@Controller('customers')
export class CustomersController {
  constructor(private prisma: PrismaService) {}

  /** Admin only. Never returns password hashes. */
  @Get()
  @UseGuards(AdminGuard)
  findAll() {
    return this.prisma.customer.findMany({ select: { id: true, name: true, email: true, role: true } });
  }
}

@Controller('rooms')
export class RoomsController {
  constructor(private prisma: PrismaService) {}

  @Post()
  @UseGuards(AdminGuard)
  create(@Body() dto: CreateRoomDto) {
    return this.prisma.room.create({ data: dto });
  }

  /** Rooms from the database plus their live booking state (derived from the Reservation table). */
  @Get()
  @UseGuards(AuthGuard)
  async findAll() {
    const today = startOfTodayUtc();
    const rooms = await this.prisma.room.findMany({
      orderBy: { id: 'asc' },
      include: {
        reservations: {
          where: { status: { in: ['PENDING', 'CONFIRMED'] }, checkOut: { gt: today } },
          select: { id: true, checkIn: true, checkOut: true, status: true }, // no guest details
          orderBy: { checkIn: 'asc' },
        },
      },
    });
    return rooms.map(({ reservations, ...room }) => ({
      ...room,
      bookedNow: reservations.some((r) => r.checkIn <= new Date() && r.checkOut > new Date()),
      upcomingBookings: reservations.length,
      bookings: reservations,
    }));
  }

  @Get('availability')
  @UseGuards(AuthGuard)
  available(@Query('checkIn') ci: string, @Query('checkOut') co: string) {
    const checkIn = new Date(ci);
    const checkOut = new Date(co);
    assertValidStay(checkIn, checkOut);
    return this.prisma.room.findMany({
      where: {
        reservations: {
          none: {
            status: { in: ['PENDING', 'CONFIRMED'] },
            checkIn: { lt: checkOut },
            checkOut: { gt: checkIn },
          },
        },
      },
    });
  }
}

@Controller('events')
export class EventsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @UseGuards(AdminGuard)
  list() {
    return this.prisma.eventLog.findMany({ orderBy: { id: 'desc' }, take: 50 });
  }
}
