import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma.service';
import { MessagingModule } from './messaging';
import { CustomersController, RoomsController, EventsController } from './customers-rooms.controller';
import { ReservationsController, ReservationsService } from './reservations';
import { ReservationConsumer } from './reservation.consumer';
import { AuthController, AuthService } from './auth';

@Module({
  imports: [PrismaModule, MessagingModule],
  controllers: [
    AuthController, CustomersController, RoomsController, EventsController,
    ReservationsController, ReservationConsumer,
  ],
  providers: [ReservationsService, AuthService],
})
export class AppModule {}
