const path = require('path');
const express = require('express');
const cors = require('cors');
const session = require('express-session');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const { pool, testConnection } = require('./config/db');
const authRoutes = require('./routes/authRoutes');
const journeysRoutes = require('./routes/journeysRoutes');
const memoriesRoutes = require('./routes/memoriesRoutes');
const memoriesController = require('./controllers/memoriesController');
const { requireAuth } = require('./middleware/authMiddleware');

const app = express();
const PORT = Number(process.env.PORT) || 5000;

const ALLOWED_DEV_ORIGINS = [
  'http://localhost:5500',
  'http://127.0.0.1:5500',
];

if (!process.env.SESSION_SECRET) {
  console.error(
    'Missing required environment variable: SESSION_SECRET. Copy backend/.env.example to backend/.env and configure it.'
  );
  process.exit(1);
}

// Core middleware
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_DEV_ORIGINS.includes(origin)) {
        return callback(null, true);
      }
      const corsError = new Error('Origin not allowed by CORS');
      corsError.status = 403;
      return callback(corsError);
    },
    credentials: true,
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
  session({
    name: 'postcards.sid',
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: false, // Local HTTP development only
    },
  })
);

// Serve uploaded photographs safely from backend/uploads only
const UPLOADS_DIR = path.join(__dirname, 'uploads');
app.use(
  '/uploads',
  express.static(UPLOADS_DIR, {
    dotfiles: 'deny',
    index: false,
    fallthrough: true,
    setHeaders(res) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  })
);

// Authentication & workspace routes
app.use('/api/auth', authRoutes);
app.use('/api/journeys', journeysRoutes);
app.use('/api/memories', memoriesRoutes);
app.get('/api/favourites', requireAuth, memoriesController.listFavourites);

// Basic health check endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    message: 'Postcards & Pages backend is running.',
  });
});

// MySQL connection verification endpoint
app.get('/api/health/db', async (req, res) => {
  try {
    await pool.query('SELECT 1 AS ok');
    res.json({
      status: 'ok',
      database: 'connected',
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      database: 'disconnected',
      message: error.message || error.code || 'Unable to connect to MySQL.',
    });
  }
});

// Handle CORS and malformed JSON errors cleanly
app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  res.status(status).json({
    status: 'error',
    message: status === 403 ? 'CORS origin not allowed.' : 'Internal server error.',
  });
});

app.listen(PORT, async () => {
  console.log(`Server listening on http://localhost:${PORT}`);
  try {
    await testConnection();
    console.log('MySQL connection verified successfully.');
  } catch (error) {
    const reason = error.message || error.code || 'Unable to connect to MySQL.';
    console.warn(`MySQL connection check failed: ${reason}`);
  }
});
