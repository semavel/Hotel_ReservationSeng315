Hotel Reservation System

A hotel booking app I built for SENG315 / SENG451 (Homework II). Guests sign up, look at the rooms, search for rooms that are free on a date range, book one, and cancel it later. An admin can see every reservation and a log of the events that went through RabbitMQ.

Bookings are not confirmed instantly. The API saves them as PENDING, publishes an event, and a consumer flips them to CONFIRMED in the background.

Live site: https://hotel-reservationseng315.onrender.com/

The site is on Render's free tier, so it sleeps when nobody is using it. The first request after a break can take 30 to 60 seconds.

Author: YOUR NAME, student ID YOUR_ID, section YOUR_SECTION, Group YOUR_GROUP

What it does
Register and log in (passwords hashed with scrypt, login gives a JWT valid for 8 hours)
Browse rooms and see whether each one is booked right now
Search which rooms are free between a check-in and check-out date
Book a room. Two people cannot get the same room for overlapping dates
See "my reservations" and cancel your own
Admin page: all reservations, all customers, add rooms, and the event log written by the consumer
How it's put together
Layer	What I used	Role
API	NestJS (REST)	Validates requests, checks the login token, returns JSON
Messaging	RabbitMQ on CloudAMQP	Carries reservation.created and reservation.cancelled events
Data	Prisma + PostgreSQL (Neon)	Customers, rooms, reservations, event log

What happens when someone books a room:

The browser sends POST /reservations with the login token.
The API validates the dates, then runs a check-and-insert inside a Serializable transaction. If another active booking overlaps, the answer is 409.
The reservation is stored as PENDING and reservation.created is published to the reservation_events queue.
The consumer receives it and moves the reservation from PENDING to CONFIRMED. It only touches PENDING rows, so a booking cancelled in the meantime is never brought back. It then writes a row to EventLog.
The consumer acknowledges the message. If something fails, the message is rejected without requeueing, so one bad message cannot loop forever.

Cancelling sets the status to CANCELLED and publishes reservation.cancelled, which the consumer records in the event log. Availability itself is calculated from the reservation table, so the room is free again as soon as the cancel request finishes.

The API and the consumer run in the same Nest process (a hybrid app), so it deploys as a single Render service without Docker.

Running it locally

You need Node.js (24.9 or newer if you want the tests to run, because the Nest packages are ES modules), a PostgreSQL database, and a RabbitMQ URL. I used free Neon and CloudAMQP instances instead of Docker.

bash
git clone https://github.com/semavel/Hotel_ReservationSeng315.git
cd Hotel_ReservationSeng315
npm install

Create a .env file (see .env.example):

DATABASE_URL=postgresql://user:pass@host:5432/dbname?sslmode=require
RABBITMQ_URL=amqps://user:pass@host/vhost
JWT_SECRET=any_long_random_string
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=choose_a_password

PORT defaults to 3000 (Render sets it by itself). The app refuses to start without JWT_SECRET. On startup it creates or updates the admin account from ADMIN_EMAIL and ADMIN_PASSWORD.

Then:

bash
npx prisma migrate deploy   # apply the migrations in prisma/migrations
npm run seed                # inserts 6 rooms if the Room table is empty
npm run start:dev

The site is at http://localhost:3000.

To look at what is actually stored in the database, run npm run check-db. It prints the customers, rooms, reservations and the latest event log rows (never password hashes).

Endpoints
Method	Path	Who	What it does
POST	/auth/register	anyone	Create an account, returns a token
POST	/auth/login	anyone	Log in, returns a token
GET	/auth/me	logged in	Current user
GET	/rooms	logged in	Rooms with booking state (no guest details)
GET	/rooms/availability?checkIn=&checkOut=	logged in	Rooms free for those dates
POST	/rooms	admin	Add a room
POST	/reservations	logged in	Book a room (the guest comes from the token)
GET	/reservations/mine	logged in	My reservations
GET	/reservations/:id	owner or admin	One reservation
PATCH	/reservations/:id/cancel	owner or admin	Cancel
GET	/reservations	admin	All reservations
GET	/customers	admin	All customers
GET	/events	admin	Last 50 events from the consumer

Send the token as Authorization: Bearer <token>.

Example booking:

json
POST /reservations
{
  "roomId": 3,
  "checkIn": "2026-12-20",
  "checkOut": "2026-12-23"
}

Responses you'll see: 400 for bad input or dates in the past, 401 when not logged in, 403 when touching someone else's reservation or an admin route, 404 for an unknown room or reservation, 409 when the room is already booked for those dates.

Project layout
src/
  main.ts                       starts the API and the RabbitMQ consumer
  app.module.ts
  auth.ts                       passwords, JWT, guards, login/register
  reservations.ts               booking and cancelling, publishes events
  customers-rooms.controller.ts customers, rooms, availability, events
  messaging.ts                  RabbitMQ publisher
  reservation.consumer.ts       RabbitMQ consumer
  prisma.service.ts             Prisma connection
  dto.ts, dates.ts              input validation
prisma/
  schema.prisma                 data model
  migrations/                   migration history
scripts/                        seed.js, check-db.js
public/                         HTML/CSS/JS user interface
test/                           API tests
Tests
bash
npm test          # consumer, reservation and auth tests
npm run test:e2e  # REST API tests

Prisma and RabbitMQ are mocked in these tests. They cover login rules, admin-only routes, double booking (409), past dates (400), cancelling someone else's reservation (403), and the consumer confirming and acknowledging events.

Things I'd improve with more time
Retry or an outbox for events, so a booking can't stay PENDING if RabbitMQ is down at the wrong moment
A dead-letter queue to inspect rejected messages
Rate limiting on login
Price as a decimal type, and a total price for the whole stay
A calendar view for picking dates
Notes

The user interface is built on the free "Sogo" Bootstrap hotel template from ThemeWagon (https://themewagon.com/themes/free-bootstrap-4-html5-responsive-hotel-website-template-sogo/), connected to my own API. I used AI tools for parts of the project, as the assignment allows, and I went through each layer myself.

Documentation I relied on: the NestJS docs (microservices / RabbitMQ), Prisma docs, RabbitMQ tutorials, and the CloudAMQP, Neon and Render guides.
