const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const express = require('express');
const dotenv = require('dotenv');
const cors = require('cors');
const { createRemoteJWKSet, jwtVerify } = require('jose-cjs');

dotenv.config();

const app = express();
const port = process.env.PORT || 8080;

const ALLOWED_AMENITIES = [
  'Whiteboard',
  'Projector',
  'Wi-Fi',
  'Power Outlets',
  'Quiet Zone',
  'Air Conditioning',
];

// ---------------------------------------------------------------------------
// CORS: only the deployed client (CLIENT_URL) and local dev, with credentials
// so the httpOnly auth cookie can be sent cross-origin.
// ---------------------------------------------------------------------------
const allowedOrigins = [process.env.CLIENT_URL, 'http://localhost:3000'].filter(Boolean);
app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser clients (no Origin header) and allowlisted origins.
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
  })
);
app.use(express.json());

// ---------------------------------------------------------------------------
// Database: lazy, cached connection so routes can be registered immediately
// (important on Vercel cold starts — no 404s while MongoDB connects).
// ---------------------------------------------------------------------------
let dbPromise = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      const uri = process.env.MONGODB_URI;
      if (!uri) {
        throw new Error('MONGODB_URI is not set');
      }
      const client = new MongoClient(uri, {
        serverApi: {
          version: ServerApiVersion.v1,
          strict: true,
          deprecationErrors: true,
        },
      });
      await client.connect();
      return client.db('studynook');
    })().catch((error) => {
      // Allow the next request to retry instead of caching a failure forever.
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

async function collections() {
  const db = await getDb();
  return {
    rooms: db.collection('rooms'),
    bookings: db.collection('bookings'),
    users: db.collection('user'),
  };
}

// ---------------------------------------------------------------------------
// Auth: JWT issued by BetterAuth on the client, verified against its JWKS.
// Token may arrive as `Authorization: Bearer <jwt>` or in the httpOnly
// `token` cookie. Sets req.user = { id, email }.
// ---------------------------------------------------------------------------
let JWKS = null;
try {
  if (process.env.CLIENT_URL) {
    JWKS = createRemoteJWKSet(new URL(`${process.env.CLIENT_URL}/api/auth/jwks`));
  }
} catch {
  JWKS = null;
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

const verifyToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  let token = null;
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    token = authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  if (!token) {
    token = parseCookies(req).token || null;
  }
  if (!token) {
    return res.status(401).json({ message: 'Unauthorized access' });
  }
  if (!JWKS) {
    return res.status(500).json({ message: 'Authentication is not configured' });
  }
  try {
    const { payload } = await jwtVerify(token, JWKS);
    req.user = { id: payload.sub, email: payload.email };
    return next();
  } catch {
    return res.status(401).json({ message: 'Unauthorized access' });
  }
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeAmenity(value) {
  // Legacy data used a non-breaking hyphen (U+2011) in "Wi‑Fi".
  return String(value).replace(/[‐-―]/g, '-').trim();
}

// Returns { amenities } or { error }.
function validateAmenities(input) {
  if (input === undefined || input === null) return { amenities: [] };
  if (!Array.isArray(input)) return { error: 'Amenities must be an array' };
  const amenities = [...new Set(input.map(normalizeAmenity))];
  const invalid = amenities.filter((a) => !ALLOWED_AMENITIES.includes(a));
  if (invalid.length > 0) {
    return { error: `Invalid amenities: ${invalid.join(', ')}` };
  }
  return { amenities };
}

// Validates room fields. With partial=true only provided fields are checked
// (for PUT/PATCH). Returns { data } with whitelisted, coerced fields or { error }.
function validateRoomFields(body, { partial = false } = {}) {
  const data = {};
  const source = body || {};

  const stringFields = ['roomName', 'description', 'image', 'floor'];
  for (const field of stringFields) {
    if (source[field] === undefined) {
      if (!partial) return { error: `${field} is required` };
      continue;
    }
    const value = String(source[field]).trim();
    if (!value) return { error: `${field} is required` };
    data[field] = value;
  }

  if (source.capacity === undefined) {
    if (!partial) return { error: 'capacity is required' };
  } else {
    const capacity = Number(source.capacity);
    if (!Number.isFinite(capacity) || capacity <= 0) {
      return { error: 'capacity must be a number greater than 0' };
    }
    data.capacity = capacity;
  }

  if (source.hourlyRate === undefined) {
    if (!partial) return { error: 'hourlyRate is required' };
  } else {
    const hourlyRate = Number(source.hourlyRate);
    if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
      return { error: 'hourlyRate must be a number of 0 or more' };
    }
    data.hourlyRate = hourlyRate;
  }

  if (source.amenities === undefined) {
    if (!partial) data.amenities = [];
  } else {
    const { amenities, error } = validateAmenities(source.amenities);
    if (error) return { error };
    data.amenities = amenities;
  }

  return { data };
}

function isRoomOwner(room, user) {
  return Boolean(
    (room.ownerId && user.id && room.ownerId === user.id) ||
      (room.ownerEmail && user.email && room.ownerEmail === user.email)
  );
}

function serverError(res, error, message) {
  console.error(message, error);
  return res.status(500).json({ message });
}

const router = express.Router();

// Health check
router.get('/', (req, res) => {
  res.send('StudyNook server is running!');
});

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------

// Create a room (private)
router.post('/rooms', verifyToken, async (req, res) => {
  try {
    const { data, error } = validateRoomFields(req.body);
    if (error) return res.status(400).json({ message: error });

    const { rooms } = await collections();
    const newRoom = {
      ...data,
      ownerId: req.user.id,
      ownerEmail: req.user.email,
      bookingCount: 0,
      createdAt: new Date(),
    };
    const result = await rooms.insertOne(newRoom);
    return res.status(201).json({
      message: 'Room added successfully',
      insertedId: result.insertedId,
      room: { ...newRoom, _id: result.insertedId },
    });
  } catch (error) {
    return serverError(res, error, 'Failed to create room');
  }
});

// Latest 6 rooms for the home page (public). Registered before /rooms/:id.
async function featuredRooms(req, res) {
  try {
    const { rooms } = await collections();
    const results = await rooms.find().sort({ createdAt: -1 }).limit(6).toArray();
    return res.json(results);
  } catch (error) {
    return serverError(res, error, 'Failed to fetch featured rooms');
  }
}
router.get('/rooms/featured', featuredRooms);
router.get('/featured', featuredRooms);

// All rooms with search + filters (public)
router.get('/rooms', async (req, res) => {
  try {
    const { search, amenities, minRate, maxRate, floor } = req.query;
    const query = {};

    if (search) {
      query.roomName = { $regex: escapeRegExp(search), $options: 'i' };
    }

    if (amenities) {
      const list = (Array.isArray(amenities) ? amenities.join(',') : String(amenities))
        .split(',')
        .map(normalizeAmenity)
        .filter(Boolean);
      if (list.length > 0) {
        query.amenities = { $in: list };
      }
    }

    const rateQuery = {};
    if (minRate !== undefined && minRate !== '') {
      const min = Number(minRate);
      if (!Number.isFinite(min)) return res.status(400).json({ message: 'minRate must be a number' });
      rateQuery.$gte = min;
    }
    if (maxRate !== undefined && maxRate !== '') {
      const max = Number(maxRate);
      if (!Number.isFinite(max)) return res.status(400).json({ message: 'maxRate must be a number' });
      rateQuery.$lte = max;
    }
    if (Object.keys(rateQuery).length > 0) {
      query.hourlyRate = rateQuery;
    }

    if (floor) {
      query.floor = { $regex: escapeRegExp(floor), $options: 'i' };
    }

    const { rooms } = await collections();
    const results = await rooms.find(query).sort({ createdAt: -1 }).toArray();
    return res.json(results);
  } catch (error) {
    return serverError(res, error, 'Failed to fetch rooms');
  }
});

// Rooms listed by the logged-in user (private)
router.get('/my-listings', verifyToken, async (req, res) => {
  try {
    const { rooms } = await collections();
    const results = await rooms
      .find({ $or: [{ ownerId: req.user.id }, { ownerEmail: req.user.email }] })
      .sort({ createdAt: -1 })
      .toArray();
    return res.json(results);
  } catch (error) {
    return serverError(res, error, 'Failed to fetch your listings');
  }
});

// Room details (public)
router.get('/rooms/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid room id' });
    }
    const { rooms } = await collections();
    const room = await rooms.findOne({ _id: new ObjectId(id) });
    if (!room) return res.status(404).json({ message: 'Room not found' });
    return res.json(room);
  } catch (error) {
    return serverError(res, error, 'Failed to fetch room');
  }
});

// Update a room (private, owner only)
async function updateRoom(req, res) {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid room id' });
    }
    const { data, error } = validateRoomFields(req.body, { partial: true });
    if (error) return res.status(400).json({ message: error });
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ message: 'No valid fields to update' });
    }

    const { rooms } = await collections();
    const room = await rooms.findOne({ _id: new ObjectId(id) });
    if (!room) return res.status(404).json({ message: 'Room not found' });
    if (!isRoomOwner(room, req.user)) {
      return res.status(403).json({ message: 'Forbidden: You do not own this room' });
    }

    const result = await rooms.updateOne(
      { _id: new ObjectId(id) },
      { $set: { ...data, updatedAt: new Date() } }
    );
    return res.json({ message: 'Room updated successfully', modifiedCount: result.modifiedCount });
  } catch (error) {
    return serverError(res, error, 'Failed to update room');
  }
}
router.put('/rooms/:id', verifyToken, updateRoom);
router.patch('/rooms/:id', verifyToken, updateRoom);

// Delete a room (private, owner only)
router.delete('/rooms/:id', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid room id' });
    }
    const { rooms, bookings, users } = await collections();
    const room = await rooms.findOne({ _id: new ObjectId(id) });
    if (!room) return res.status(404).json({ message: 'Room not found' });
    if (!isRoomOwner(room, req.user)) {
      return res.status(403).json({ message: 'Forbidden: You do not own this room' });
    }

    // Cancel this room's confirmed bookings and remove their ids from
    // every user's bookings array.
    const roomBookings = await bookings
      .find({ roomId: id, status: 'confirmed' })
      .project({ _id: 1 })
      .toArray();
    if (roomBookings.length > 0) {
      const bookingIds = roomBookings.map((b) => b._id);
      await bookings.updateMany(
        { _id: { $in: bookingIds } },
        { $set: { status: 'cancelled', cancelledAt: new Date() } }
      );
      await users.updateMany(
        {},
        { $pull: { bookings: { $in: [...bookingIds, ...bookingIds.map(String)] } } }
      );
    }

    await rooms.deleteOne({ _id: new ObjectId(id) });
    return res.json({ message: 'Room deleted successfully' });
  } catch (error) {
    return serverError(res, error, 'Failed to delete room');
  }
});

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------

// Book a room (private). Prevents double-booking with an overlap check.
async function createBooking(req, res) {
  try {
    const body = req.body || {};
    const roomId = body.roomId ? String(body.roomId) : '';
    const date = body.date ? String(body.date) : '';
    const startHour = Number(body.startHour);
    const endHour = Number(body.endHour);
    const note = String(body.note ?? body.message ?? body.specialNote ?? '');

    if (!roomId || !ObjectId.isValid(roomId)) {
      return res.status(400).json({ message: 'A valid roomId is required' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
      return res.status(400).json({ message: 'date must be in YYYY-MM-DD format' });
    }
    const today = new Date().toISOString().slice(0, 10);
    if (date < today) {
      return res.status(400).json({ message: 'Booking date must be today or a future date' });
    }
    if (!Number.isInteger(startHour) || !Number.isInteger(endHour)) {
      return res.status(400).json({ message: 'startHour and endHour must be whole hours' });
    }
    if (startHour < 8 || startHour > 20) {
      return res.status(400).json({ message: 'startHour must be between 8 and 20' });
    }
    if (endHour <= startHour || endHour > 21) {
      return res.status(400).json({ message: 'endHour must be after startHour and no later than 21' });
    }

    const { rooms, bookings, users } = await collections();
    const room = await rooms.findOne({ _id: new ObjectId(roomId) });
    if (!room) return res.status(404).json({ message: 'Room not found' });

    // Overlap: an existing confirmed booking on the same date whose
    // [startHour, endHour) range intersects the requested range.
    const conflict = await bookings.findOne({
      roomId,
      date,
      status: 'confirmed',
      startHour: { $lt: endHour },
      endHour: { $gt: startHour },
    });
    if (conflict) {
      return res
        .status(409)
        .json({ message: 'This room is already booked for the selected time slot' });
    }

    const booking = {
      roomId,
      userId: req.user.id,
      userEmail: req.user.email,
      date,
      startHour,
      endHour,
      totalCost: (endHour - startHour) * (Number(room.hourlyRate) || 0),
      note,
      status: 'confirmed',
      createdAt: new Date(),
    };
    const result = await bookings.insertOne(booking);
    const bookingId = result.insertedId;

    await rooms.updateOne(
      { _id: new ObjectId(roomId) },
      { $inc: { bookingCount: 1 } }
    );

    // Best effort: track the booking on the user document too.
    if (req.user.email) {
      try {
        await users.updateOne(
          { email: req.user.email },
          { $push: { bookings: String(bookingId) } }
        );
      } catch {
        // The booking itself is already saved; don't fail the request.
      }
    }

    return res.status(201).json({
      message: 'Room booked successfully!',
      insertedId: bookingId,
      booking: { ...booking, _id: bookingId },
    });
  } catch (error) {
    return serverError(res, error, 'Failed to create booking');
  }
}
router.post('/bookings', verifyToken, createBooking);
router.post('/roomBooking', verifyToken, createBooking);

// My bookings (private), populated with room name/image.
async function myBookings(req, res) {
  try {
    const { rooms, bookings } = await collections();
    const results = await bookings
      .find({ $or: [{ userId: req.user.id }, { userEmail: req.user.email }] })
      .sort({ createdAt: -1 })
      .toArray();

    const roomIds = [
      ...new Set(results.map((b) => b.roomId).filter((id) => ObjectId.isValid(id))),
    ].map((id) => new ObjectId(id));
    const roomDocs = roomIds.length
      ? await rooms.find({ _id: { $in: roomIds } }).toArray()
      : [];
    const roomById = new Map(roomDocs.map((room) => [String(room._id), room]));

    return res.json(
      results.map((booking) => {
        const room = roomById.get(String(booking.roomId));
        return {
          ...booking,
          roomName: room ? room.roomName : 'Room no longer available',
          roomImage: room ? room.image : null,
        };
      })
    );
  } catch (error) {
    return serverError(res, error, 'Failed to fetch your bookings');
  }
}
router.get('/bookings/my', verifyToken, myBookings);
router.get('/my-bookings', verifyToken, myBookings);

// Cancel a booking (private, owner only)
router.patch('/bookings/:id/cancel', verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid booking id' });
    }
    const { rooms, bookings, users } = await collections();
    const booking = await bookings.findOne({ _id: new ObjectId(id) });
    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    const isOwner =
      (booking.userId && req.user.id && booking.userId === req.user.id) ||
      (booking.userEmail && req.user.email && booking.userEmail === req.user.email);
    if (!isOwner) {
      return res.status(403).json({ message: 'Forbidden: You do not own this booking' });
    }
    if (booking.status === 'cancelled') {
      return res.status(400).json({ message: 'Booking is already cancelled' });
    }

    await bookings.updateOne(
      { _id: new ObjectId(id) },
      { $set: { status: 'cancelled', cancelledAt: new Date() } }
    );

    if (req.user.email) {
      try {
        await users.updateOne(
          { email: req.user.email },
          { $pull: { bookings: { $in: [id, new ObjectId(id)] } } }
        );
      } catch {
        // Best effort only.
      }
    }

    if (ObjectId.isValid(booking.roomId)) {
      await rooms.updateOne(
        { _id: new ObjectId(booking.roomId), bookingCount: { $gt: 0 } },
        { $inc: { bookingCount: -1 } }
      );
    }

    return res.json({ message: 'Booking cancelled' });
  } catch (error) {
    return serverError(res, error, 'Failed to cancel booking');
  }
});

// Mount the same router with and without the /api prefix.
app.use('/api', router);
app.use('/', router);

// JSON 404 + error handler (e.g. malformed JSON bodies).
app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});
// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  if (error && error.message === 'Not allowed by CORS') {
    return res.status(403).json({ message: 'Not allowed by CORS' });
  }
  console.error(error);
  return res.status(500).json({ message: 'Internal server error' });
});

if (!process.env.VERCEL && require.main === module) {
  app.listen(port, () => {
    console.log(`StudyNook server listening on port ${port}`);
  });
}

module.exports = app;
