// MediLink web server. Start with:  npm start
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
require('dotenv').config({ quiet: true });

const { pool } = require('./config/db');
const csrf = require('./middleware/csrf');
const { parseUpload } = require('./services/documents');
const { loadAccount, requireLogin, requireType, requireRole, homeFor } = require('./middleware/auth');
const authRoutes = require('./routes/auth');
const hospitalRoutes = require('./routes/hospitals');
const accountRoutes = require('./routes/accounts');
const patientRoutes = require('./routes/patients');

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const root = path.join(__dirname, '..');

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.startsWith('change-me')) {
  console.error('Set SESSION_SECRET in .env to a long random string before starting.');
  process.exit(1);
}

// HTTPS is used automatically once the mkcert certificate files exist (see README)
const certFile = path.join(root, 'certs', 'localhost.pem');
const keyFile = path.join(root, 'certs', 'localhost-key.pem');
const useHttps = fs.existsSync(certFile) && fs.existsSync(keyFile);

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(helmet({
  hsts: false,
  contentSecurityPolicy: { directives: useHttps ? {} : { upgradeInsecureRequests: null } },
}));
app.use(express.static(path.join(root, 'public')));
app.use(express.urlencoded({ extended: false }));

// Server-side sessions: the browser only holds an unreadable ID, and it expires after 30 idle minutes
app.use(session({
  name: 'medilink.sid',
  secret: process.env.SESSION_SECRET,
  store: new MySQLStore({ createDatabaseTable: false }, pool),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, sameSite: 'lax', secure: useHttps, maxAge: IDLE_TIMEOUT_MS },
}));

app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store'); // keeps the Back button from revealing pages after sign-out
  next();
});
app.use(parseUpload);
app.use(csrf);
app.use(loadAccount);
app.use(authRoutes);

app.get('/', (req, res) => res.redirect(req.account ? homeFor(req.account) : '/login'));

// Who manages whom: System Admin -> hospitals and their admins, Hospital Admin -> own doctors and records staff
const systemAdmin = [requireLogin, requireRole('system_admin')];
app.use('/hospitals/:hospitalId/admins', systemAdmin, accountRoutes.hospitalAdminScope, accountRoutes.router);
app.use('/hospitals', systemAdmin, hospitalRoutes);
app.use('/staff', requireLogin, requireRole('hospital_admin'), accountRoutes.staffScope, accountRoutes.router);
app.use('/patients', requireLogin, requireRole('doctor', 'records_staff', 'hospital_admin'), patientRoutes);

// Placeholders until the dashboard and patient portal are built in later steps
app.get('/home', requireLogin, requireType('user'), (req, res) => res.render('home', { title: 'Dashboard' }));
app.get('/records', requireLogin, requireType('patient'), (req, res) => res.render('home', { title: 'My Records' }));

app.use((req, res) => res.status(404).render('error', { title: 'Page not found', message: 'There is nothing at this address.' }));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Something went wrong', message: 'Please try again in a moment.' });
});

const port = Number(process.env.PORT) || 3000;
const server = useHttps
  ? https.createServer({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }, app)
  : http.createServer(app);

server.listen(port, () => {
  console.log(`MediLink is running at ${useHttps ? 'https' : 'http'}://localhost:${port}`);
  if (!useHttps) console.log('Running without HTTPS. See the README to add a local certificate.');
});
