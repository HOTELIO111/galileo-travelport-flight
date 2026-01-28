const express = require('express');
const session = require('express-session');

const app = express(); // ✅ MUST COME FIRST

app.use(express.json());

// ✅ ADD SESSION MIDDLEWARE (BEFORE ROUTES)
app.use(
  session({
    secret: 'travelport-secret',
    resave: false,
    saveUninitialized: true,
    cookie: {
      secure: false,          // true only if HTTPS
      maxAge: 30 * 60 * 1000  // 30 minutes
    }
  })
);

// routes
const hotelRoutes = require('./hotel.routes');
const flightRoutes = require('./flight.routes');

// mount routes (AFTER session)
app.use('/hotel', hotelRoutes);
app.use('/flight', flightRoutes);

const PORT = 3001;
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});
