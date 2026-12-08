# Hotel Reservation System

You can register a customer, check which rooms are free for a date range, book it, and cancel it later. Bookings aren't confirmed right away: the API saves them as `PENDING` and hands them to RabbitMQ, and a consumer confirms them in the background.

Live site: https://hotel-reservationseng315.onrender.com/
API docs (Swagger): https://hotel-reservationseng315.onrender.com/api

> The site runs on Render's free tier, so it falls asleep when nobody's using it. The first request after a while can take 30 to 60 seconds. If the page looks stuck, give it a minute.


## What it does

- Add and look up customers (emails have to be unique)
- Check room availability for a check-in / check-out range
- Create a reservation, which starts as `PENDING` and turns `CONFIRMED` once the consumer processes it
- Cancel a reservation, which frees the room again
- See a small list of notifications written by the message consumer

## How it's put together

There are three layers, and I tried to keep them separate:

| Layer | What I used | What it's for |
|---|---|---|
| API | NestJS (REST) | Takes requests, validates input, returns JSON |
| Messaging | RabbitMQ (hosted on CloudAMQP) | Passes `reservation.created` and `reservation.cancelled` events |
| Data | Prisma + PostgreSQL | Stores customers, rooms, reservations, notifications |

The flow for a booking:

1. The browser (or Postman) calls `POST /reservations`.
2. The API checks the input and looks for overlapping bookings. If there's a clash it answers `409`.
3. If the room is free, the reservation is saved as `PENDING` and an event goes onto the RabbitMQ queue.
4. The consumer picks up the event, sets the reservation to `CONFIRMED`, and writes a notification row.
5. The UI shows the new status the next time it loads the list.

The architecture diagram is in `docs/architecture.png`.

## Running it locally

You'll need Node 18 or newer, a PostgreSQL database, and a RabbitMQ URL. I didn't use Docker, so I pointed everything at free hosted services (Neon for Postgres, CloudAMQP for RabbitMQ). A local Postgres and a local RabbitMQ would work too.

```bash
git clone https://github.com/semavel/Hotel_ReservationSeng315.git
cd Hotel_ReservationSeng315
npm install
cp .env.example .env
```

Open `.env` and fill in:

```
DATABASE_URL="postgresql://user:password@host/dbname"
RABBITMQ_URL="amqps://user:password@host/vhost"
Port is filled in by render automatically once the site is live
```

Then set up the database and start the app:

```bash
npx prisma migrate dev
npx prisma db seed
npm run start:dev
```

The UI is at http://localhost:3000 and Swagger is at http://localhost:3000/api.

## Endpoints

| Method | Path | What it does |
|---|---|---|
| POST | `/customers` | Create a customer |
| GET | `/customers`, `/customers/:id` | List customers or get one |
| GET | `/rooms` | List rooms |
| GET | `/availability?from=&to=&guests=` | Rooms that are free for those dates |
| POST | `/reservations` | Book a room |
| GET | `/reservations`, `/reservations/:id` | List reservations or get one |
| PATCH | `/reservations/:id/cancel` | Cancel a reservation |
| GET | `/notifications` | Messages written by the consumer |

Example booking request:

```json
POST /reservations
{
  "customerId": 1,
  "roomId": 3,
  "checkIn": "2026-12-20",
  "checkOut": "2026-12-23"
}
```

Errors you'll see on purpose: `400` for bad input (like a check-out before check-in), `404` for an unknown customer, room, or reservation, and `409` when the room is already booked for those dates.

## Project layout

```
src/
  customers/       customer endpoints
  rooms/           room listing and availability
  reservations/    booking and cancelling, publishes the events
  messaging/       RabbitMQ consumer
  prisma/          Prisma service
prisma/
  schema.prisma    data model
  migrations/      migration history
  seed.ts          sample rooms and customers
public/            the plain HTML/JS user interface
test/              e2e tests
docs/              diagram, screenshots, Postman collection
```

## Tests

```bash
npm test          # unit tests
npm run test:e2e  # API tests
```

They cover creating a reservation, rejecting bad dates, double booking, cancelling something that doesn't exist, and the consumer updating a reservation's status.

## Things I'd improve with more time

- Real authentication, since right now anyone can book as any customer
- Retry handling and a dead-letter queue for events that fail
- Payments and pricing for the full stay
- A nicer UI, with a calendar view instead of two date boxes

## Notes

I used AI tools for parts of this project, as the assignment allows and the UI is taken from https://themewagon.com/themes/free-bootstrap-4-html5-responsive-hotel-website-template-sogo/

Documentation I relied on: the NestJS docs (microservices / RabbitMQ), Prisma docs, RabbitMQ tutorials, and the CloudAMQP and Render guides.
