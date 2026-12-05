const path = require('path');
const express = require('express');
const cors = require('cors');
const session = require('express-session');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const { pool, testConnection } = require('./config/db');

const app = express();
const PORT = Number(process.env.PORT) || 5000;

if (!process.env.SESSION_SECRET) {
  console.error(
    'Missing required environment variable: SESSION_SECRET. Copy backend/.env.example to backend/.env and configure it.'
  );
  process.exit(1);
}

// Core middleware
app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN || true,
    credentials: true,
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    },
  })
);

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
