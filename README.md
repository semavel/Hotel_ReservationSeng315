# Hotel Reservation System

SENG315 / SENG451 - Homework II. NestJS (Node.js) REST API + RabbitMQ messaging + Prisma ORM (PostgreSQL), with a static Bootstrap UI served from `public/`.

## Architecture

```
Browser (public/*.html, js/app.js)
   | HTTP/JSON
REST API layer   (NestJS controllers, ValidationPipe, AdminGuard)
   | emit('reservation.created' | 'reservation.cancelled')            -> queue `reservation_events`
Messaging layer  (RabbitMQ via @nestjs/microservices; ReservationConsumer acks/nacks)
   | consumer updates status + writes EventLog
Data layer       (Prisma ORM -> PostgreSQL: Customer, Room, Reservation, EventLog)
```

Flow: `POST /reservations` -> availability check in a Serializable transaction -> row saved as `PENDING` -> event published -> consumer sets `CONFIRMED` and logs `reservation.confirmed`. Cancelling publishes `reservation.cancelled` -> consumer logs `availability.released`.

## Pages and flow

`login.html` (sign in / create account) -> `reservation.html` (book) -> `reservation-confirmed.html` ("Reservation made", asks whether to view your reservations) -> `my-reservations.html` (list + cancel). Admins sign in on the same page and land on `admin.html`. Booking, confirmation, my-reservations and admin pages redirect to the login page when you are not signed in, and every protected API call checks the token on the server as well.

## Roles and rules

| Action | Who | Endpoint |
|---|---|---|
| Create account / sign in | anyone | `POST /auth/register`, `POST /auth/login` (returns a JWT), `GET /auth/me` |
| Search free rooms | signed-in user | `GET /rooms/availability?checkIn=&checkOut=` |
| Book a room | signed-in user (booked for themselves) | `POST /reservations` (409 if already booked) |
| See own reservations | signed-in user | `GET /reservations/mine` |
| Cancel a reservation | the guest who owns it, or an admin | `PATCH /reservations/:id/cancel` |
| Add a room | **admin only** | `POST /rooms` |
| List all reservations / customers / events | admin only | `GET /reservations`, `/customers`, `/events` |

Requests send `Authorization: Bearer <token>`. Passwords are hashed with scrypt (random salt); tokens are HS256 JWTs valid for 8 hours. The admin account is created from `ADMIN_EMAIL` / `ADMIN_PASSWORD` on every startup.

## Run locally

```bash
cp .env.example .env        # fill in DATABASE_URL, RABBITMQ_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm ci
npx prisma migrate deploy   # applies the new `auth` migration
npx prisma generate
npm run seed                # inserts sample rooms if the Room table is empty
npm run start:dev           # http://localhost:3000
```
RabbitMQ locally: `docker run -p 5672:5672 -p 15672:15672 rabbitmq:3-management` (RABBITMQ_URL=amqp://guest:guest@localhost:5672).

## Inspecting the database

`npm run check-db` prints what PostgreSQL really holds: Customer rows (names + emails, never password hashes), Room rows, every Reservation (guest email, room, dates, status) and the latest EventLog rows written by the RabbitMQ consumer. Room availability is derived from Reservation rows, so a booking or cancellation changes it immediately (admin page -> "Rooms").

Dates: check-in in the past is rejected with `400 checkIn cannot be in the past` by both `POST /reservations` and `GET /rooms/availability` (see `src/dates.ts`); the booking page also shows the error and clears the field.

## Tests (Node 24.9+ required, Nest 12 is ESM)

```bash
npm test          # unit tests: reservation rules, admin guard, RabbitMQ consumer
npm run test:e2e  # API tests: validation, 403 for non-admins, 409 double booking, cancel ownership
```

## Manual API checks (Postman / curl)

```bash
URL=http://localhost:3000
# register a guest and an admin login; copy the "token" values
curl -s -X POST $URL/auth/register -H 'Content-Type: application/json' -d '{"name":"Ann","email":"ann@example.com","password":"password1"}'
curl -s -X POST $URL/auth/login    -H 'Content-Type: application/json' -d '{"email":"admin@hotel.com","password":"<ADMIN_PASSWORD>"}'
# 401 - no token;  403 - guest token;  201 - admin token
curl -i -X POST $URL/rooms -H 'Content-Type: application/json' -d '{"name":"101","type":"Single","pricePerNight":80}'
curl -i -X POST $URL/rooms -H 'Content-Type: application/json' -H "Authorization: Bearer $GUEST_TOKEN" -d '{"name":"101","type":"Single","pricePerNight":80}'
curl -i -X POST $URL/rooms -H 'Content-Type: application/json' -H "Authorization: Bearer $ADMIN_TOKEN" -d '{"name":"101","type":"Single","pricePerNight":80}'
# book, then book the same room/dates again -> 409 "Room is already booked for these dates"
curl -i -X POST $URL/reservations -H 'Content-Type: application/json' -H "Authorization: Bearer $GUEST_TOKEN" -d '{"roomId":1,"checkIn":"2026-12-20","checkOut":"2026-12-23"}'
# 403 - another guest's token;  200 - the owner
curl -i -X PATCH $URL/reservations/1/cancel -H "Authorization: Bearer $OTHER_GUEST_TOKEN"
curl -i -X PATCH $URL/reservations/1/cancel -H "Authorization: Bearer $GUEST_TOKEN"
```

## Deployment

Single web service (e.g. Render / Railway / Fly.io): build `npm ci && npx prisma generate && npm run build`, start `npx prisma migrate deploy && npm run start:prod`. Env vars: `DATABASE_URL` (Neon/Supabase), `RABBITMQ_URL` (CloudAMQP), `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `PORT`.
