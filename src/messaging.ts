import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { ClientProxy, ClientsModule, Transport } from '@nestjs/microservices';

@Injectable()
export class EventPublisher {
  constructor(@Inject('RABBIT') private client: ClientProxy) {}

  publish(pattern: string, payload: object) {
    this.client.emit(pattern, payload);
  }
}

@Global()
@Module({
  imports: [
    ClientsModule.register([
      {
        name: 'RABBIT',
        transport: Transport.RMQ,
        options: {
          urls: [process.env.RABBITMQ_URL as string],
          queue: 'reservation_events',
          queueOptions: { durable: true },
        },
      },
    ]),
  ],
  providers: [EventPublisher],
  exports: [EventPublisher],
})
export class MessagingModule {}