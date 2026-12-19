# 📚 StudyNook — Server

Backend API for **StudyNook – Library Study Room Booking**, a full-stack web
application where students list private study rooms and any registered user
can browse, search, filter, and book those rooms for a specific date and
time slot. Built with Node.js, Express, and MongoDB (native driver).

- **🌐 Live Site (client):** https://studynook-a9.vercel.app
- **💻 Client Repository:** https://github.com/kazikomol/studynook-a9
- **⚙️ Server Repository:** https://github.com/kazikomol/studynook-server

## ✨ Key Features

- **🔐 JWT authentication** — tokens issued by the client's BetterAuth setup
  are verified against its JWKS endpoint; accepted as a Bearer token or from
  the httpOnly `token` cookie, with `401` for missing/invalid/expired tokens.
- **🛠️ Complete room CRUD** — authenticated users create rooms and become the
  owner; only the owner can update (PUT/PATCH) or delete a listing.
- **🔎 Search & filter** — search rooms by name (`$regex`), filter by
  amenities (`$in`), hourly-rate range (`$gte`/`$lte`), and floor.
- **⭐ Latest rooms** — the featured endpoint returns the newest 6 rooms
  using MongoDB `sort()` and `limit(6)`.
- **📅 Booking system with double-booking prevention** — overlapping
  confirmed bookings for the same room, date, and time slot are rejected
  with `409`; total cost is computed server-side from the hourly rate.
- **🧾 My bookings & cancellation** — users see their bookings populated
  with room name/image, and can cancel them (status becomes `cancelled`,
  the room's `bookingCount` is decremented).
- **👤 My listings** — owners can fetch only the rooms they listed.
- **☁️ Serverless-ready** — routes register immediately with a lazy, cached
  MongoDB connection, so Vercel cold starts don't return 404s.

## 🔌 API Endpoints

Every route works both with and without the `/api` prefix
(e.g. `GET /api/rooms` and `GET /rooms`).

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| GET | `/` | Public | Health check |
| POST | `/api/rooms` | Private | Create a room |
| GET | `/api/rooms` | Public | All rooms — `?search=`, `?amenities=Wi-Fi,Projector`, `?minRate=`, `?maxRate=`, `?floor=` |
| GET | `/api/rooms/featured` (also `/api/featured`) | Public | Latest 6 rooms |
| GET | `/api/rooms/:id` | Public | Room details |
| PUT / PATCH | `/api/rooms/:id` | Private (owner) | Update a room |
| DELETE | `/api/rooms/:id` | Private (owner) | Delete a room (cancels its confirmed bookings) |
| GET | `/api/my-listings` | Private | Rooms listed by the logged-in user |
| POST | `/api/bookings` (alias `/api/roomBooking`) | Private | Book a room — `{ roomId, date, startHour, endHour, note }` |
| GET | `/api/bookings/my` (alias `/api/my-bookings`) | Private | My bookings with room name/image |
| PATCH | `/api/bookings/:id/cancel` | Private (owner) | Cancel a booking |

Booking rules: `date` is `YYYY-MM-DD` (today or future), `startHour` is a
whole hour from 8 to 20, `endHour` is after `startHour` and at most 21
(minimum booking 1 hour).

## 🚀 Local Development Setup

### Prerequisites

- Node.js v18 or higher
- A MongoDB database (e.g. MongoDB Atlas) and its connection string
- The StudyNook client running (for login/JWT), or its deployed URL

### Setup

```bash
# Clone the server repository
git clone https://github.com/kazikomol/studynook-server.git
cd studynook-server

# Install dependencies
npm install

# Create your environment file from the example, then fill in real values
cp .env.example .env

# Start the server (auto-restart on changes)
npm run dev
# …or without auto-restart
npm start
```

### Environment Variables

| Variable | Description |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string (secret — never commit it) |
| `CLIENT_URL` | Client URL, e.g. `https://studynook-a9.vercel.app` (CORS + JWT verification) |
| `PORT` | Port for local development (default `8080`) |

## 🛠️ Tech Stack

- **Runtime & Framework:** Node.js, Express 5
- **Database:** MongoDB (native driver)
- **Auth:** JWT verification via JWKS (`jose-cjs`), httpOnly cookie support
- **Config:** `dotenv`, CORS allowlist with credentials
- **Hosting:** Vercel
