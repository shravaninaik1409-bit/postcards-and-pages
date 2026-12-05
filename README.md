# Postcards & Pages

A personal travel journal web application for organizing travel journeys into albums, uploading trip photographs with stories, moods, locations, and dates, saving meaningful quotes, and exploring memories via a travel map and chronological timeline.

## Technology Stack

- **Frontend:** HTML5, CSS3, Vanilla JavaScript (Fetch API)
- **Backend:** Node.js, Express.js
- **Database:** MySQL (via XAMPP and phpMyAdmin) with `mysql2`
- **Authentication & Uploads:** `express-session`, `bcrypt`, `multer`

## Project Structure

```text
postcards/
├── frontend/
│   ├── pages/          # HTML pages
│   ├── css/            # Stylesheets
│   ├── js/             # Client-side JavaScript modules
│   └── assets/
│       └── images/     # Static UI images and icons
├── backend/
│   ├── config/         # Configuration files (e.g., MySQL pool in db.js)
│   ├── controllers/    # Request handler functions
│   ├── routes/         # Express API route definitions
│   ├── middleware/     # Custom Express middleware (auth, uploads, etc.)
│   ├── uploads/        # User-uploaded photographs (git-ignored)
│   ├── .env.example    # Environment variable template
│   ├── package.json    # Backend dependencies and scripts
│   └── server.js       # Express application entry point
├── database/           # SQL schema scripts and database documentation
├── .gitignore
└── README.md
```

## Prerequisites

- [Node.js](https://nodejs.org/) (v18 or higher recommended)
- [XAMPP](https://www.apachefriends.org/) with **Apache** (for phpMyAdmin) and **MySQL**

## Setup & Configuration

1. **Create the MySQL database in XAMPP / phpMyAdmin:**
   - Open the XAMPP Control Panel and start **Apache** and **MySQL**.
   - Open `http://localhost/phpmyadmin` in your browser.
   - Create a new database named `postcards_and_pages` (or choose another name and match it in `.env`).

2. **Configure environment variables:**
   - Copy `backend/.env.example` to `backend/.env`.
   - Update `SESSION_SECRET` with a secure random string.
   - Update `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` to match your XAMPP MySQL setup (default XAMPP MySQL often uses `DB_USER=root` and an empty `DB_PASSWORD=`).

3. **Install backend dependencies (if not already installed):**
   ```bash
   cd backend
   npm install
   ```

## Starting the Express Server

From the `backend` directory:

```bash
npm start
```

Or from the project root:

```bash
npm --prefix backend start
```

The server starts on `http://localhost:5000` (or the `PORT` configured in `backend/.env`).

## Verifying the Setup & MySQL Connection

1. Watch the server startup logs:
   - `Server listening on http://localhost:5000`
   - `MySQL connection verified successfully.`
2. Check the health endpoints in a browser or with `curl`:
   - Server health: `GET http://localhost:5000/api/health`
   - Database health: `GET http://localhost:5000/api/health/db`
