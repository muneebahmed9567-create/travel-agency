const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const nodemailer = require('nodemailer');
const cron = require('node-cron');
const multer = require('multer');
const flash = require('connect-flash');
const methodOverride = require('method-override');
const path = require('path');
const fs = require('fs');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

// Middleware
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({ secret: process.env.SESSION_SECRET || 'secret123', resave: false, saveUninitialized: false }));
app.use(flash());

// Upload setup
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'public/uploads/'),
  filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname))
});
const upload = multer({ storage });

// Mailer
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_PASS }
});

async function sendMail(to, subject, html) {
  try {
    await transporter.sendMail({ from: process.env.GMAIL_USER, to, subject, html });
  } catch (e) { console.log('Mail error:', e.message); }
}

// DB Init
async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS vendors (
      id SERIAL PRIMARY KEY, agency_name VARCHAR(255), email VARCHAR(255) UNIQUE,
      password VARCHAR(255), city VARCHAR(100), mobile VARCHAR(20),
      logo VARCHAR(255), role VARCHAR(20) DEFAULT 'vendor', status VARCHAR(20) DEFAULT 'active',
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS booking_groups (
      id SERIAL PRIMARY KEY, category VARCHAR(100), airline_name VARCHAR(100),
      airline_logo VARCHAR(255), sector_origin VARCHAR(100), sector_destination VARCHAR(100),
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS group_flights (
      id SERIAL PRIMARY KEY, booking_group_id INTEGER REFERENCES booking_groups(id),
      flight_date DATE, flight_number VARCHAR(50), origin VARCHAR(100), destination VARCHAR(100),
      departure_time VARCHAR(10), arrival_time VARCHAR(10), baggage_allowance VARCHAR(50),
      meal_included BOOLEAN DEFAULT false, price_pkr DECIMAL(10,2), seats_available INTEGER DEFAULT 50,
      status VARCHAR(20) DEFAULT 'active', created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS bookings (
      id SERIAL PRIMARY KEY, invoice_no VARCHAR(50) UNIQUE, vendor_id INTEGER REFERENCES vendors(id),
      group_flight_id INTEGER REFERENCES group_flights(id), pnr VARCHAR(50),
      passenger_name VARCHAR(255), passport_no VARCHAR(50), contact_mobile VARCHAR(20),
      contact_email VARCHAR(255), adults INTEGER DEFAULT 1, children INTEGER DEFAULT 0,
      infants INTEGER DEFAULT 0, price DECIMAL(10,2),
      payment_status VARCHAR(30) DEFAULT 'hold', booking_status VARCHAR(30) DEFAULT 'active',
      booking_type VARCHAR(20) DEFAULT 'ticket', reserved_time TIMESTAMP, cancel_deadline TIMESTAMP,
      receipt_image VARCHAR(255), created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS bank_accounts (
      id SERIAL PRIMARY KEY, bank_name VARCHAR(100), bank_logo VARCHAR(255),
      title VARCHAR(100), account_number VARCHAR(50), iban VARCHAR(50), address VARCHAR(255)
    );
    CREATE TABLE IF NOT EXISTS ledger (
      id SERIAL PRIMARY KEY, vendor_id INTEGER, booking_id INTEGER,
      date DATE, description TEXT, debit DECIMAL(10,2) DEFAULT 0,
      credit DECIMAL(10,2) DEFAULT 0, balance DECIMAL(10,2) DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS feedback (
      id SERIAL PRIMARY KEY, vendor_id INTEGER, message TEXT, rating INTEGER, created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // Seed admin
  const admin = await pool.query("SELECT * FROM vendors WHERE email='admin@gmail.com'");
  if (admin.rows.length === 0) {
    const hash = await bcrypt.hash('admin123', 10);
    await pool.query("INSERT INTO vendors (agency_name,email,password,city,mobile,role) VALUES ('Admin','admin@gmail.com',$1,'Karachi','03000000000','admin')", [hash]);
  }

  // Seed banks
  const banks = await pool.query("SELECT * FROM bank_accounts LIMIT 1");
  if (banks.rows.length === 0) {
    await pool.query(`INSERT INTO bank_accounts (bank_name,title,account_number,iban) VALUES
      ('HABIB BANK LIMITED (HBL)','TRAVEL NETWORK & TOURS','0611-7900406403','PK05HABB0006117900406403'),
      ('BANK AL-FALAH LIMITED (BAFL)','TRAVEL NETWORK & TOURS','0107-1003080776','PK55ALFH0107001003080776'),
      ('MEEZAN BANK LIMITED (MZB)','TRAVEL NETWORK & TOURS','0401-0108013434','PK17MEZN0004010108013434'),
      ('FAYSAL BANK LIMITED (FBL)','TRAVEL NETWORK & TOURS','3709-301000004867','PK50FAYS3709301000004867'),
      ('UNITED BANK LIMITED (UBL)','TRAVEL NETWORK & TOURS','1940-337541852','PK12UNIL0109000337541852')`);
  }

  // Seed flights
  const flights = await pool.query("SELECT * FROM booking_groups LIMIT 1");
  if (flights.rows.length === 0) {
    const g1 = await pool.query("INSERT INTO booking_groups (category,airline_name,sector_origin,sector_destination) VALUES ('uae','AirArabia','FAISALABAD','SHARJAH') RETURNING id");
    for (const f of [['2026-04-23',95000],['2026-04-24',90000],['2026-04-26',90000]]) {
      await pool.query("INSERT INTO group_flights (booking_group_id,flight_date,flight_number,origin,destination,departure_time,arrival_time,baggage_allowance,meal_included,price_pkr) VALUES ($1,$2,'G9 563','FAISALABAD','SHARJAH','01:45','03:45','20+7 KG',false,$3)",[g1.rows[0].id,f[0],f[1]]);
    }
    const g2 = await pool.query("INSERT INTO booking_groups (category,airline_name,sector_origin,sector_destination) VALUES ('uae','AirSial','LAHORE','DUBAI') RETURNING id");
    for (const f of [['2026-04-23','13:20','15:40',90000],['2026-04-26','11:50','14:30',90000],['2026-04-28','13:20','15:40',90000],['2026-04-30','11:50','14:30',85000]]) {
      await pool.query("INSERT INTO group_flights (booking_group_id,flight_date,flight_number,origin,destination,departure_time,arrival_time,baggage_allowance,meal_included,price_pkr) VALUES ($1,$2,'PF 786','LAHORE','DUBAI',$3,$4,'20+7 KG',true,$5)",[g2.rows[0].id,f[0],f[1],f[2],f[3]]);
    }
  }
}

// Auth middleware
function authMiddleware(req, res, next) {
  if (!req.session.vendor) return res.redirect('/login');
  next();
}

// Routes
app.get('/', (req, res) => res.redirect('/login'));

app.get('/login', (req, res) => res.render('login', { error: req.flash('error') }));

app.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const result = await pool.query("SELECT * FROM vendors WHERE email=$1", [email]);
  if (result.rows.length === 0) { req.flash('error', 'Email not found'); return res.redirect('/login'); }
  const vendor = result.rows[0];
  const match = await bcrypt.compare(password, vendor.password);
  if (!match) { req.flash('error', 'Wrong password'); return res.redirect('/login'); }
  req.session.vendor = vendor;
  res.redirect(vendor.role === 'admin' ? '/admin/dashboard' : '/vendor/dashboard');
});

app.get('/register', (req, res) => res.render('register', { error: req.flash('error') }));

app.post('/register', async (req, res) => {
  const { agency_name, email, password, city, mobile } = req.body;
  const hash = await bcrypt.hash(password, 10);
  try {
    await pool.query("INSERT INTO vendors (agency_name,email,password,city,mobile) VALUES ($1,$2,$3,$4,$5)", [agency_name, email, hash, city, mobile]);
    res.redirect('/login');
  } catch (e) { req.flash('error', 'Email already exists'); res.redirect('/register'); }
});

app.get('/logout', (req, res) => { req.session.destroy(); res.redirect('/login'); });

// VENDOR ROUTES
app.get('/vendor/dashboard', authMiddleware, async (req, res) => {
  const vid = req.session.vendor.id;
  const total = await pool.query("SELECT COUNT(*) FROM bookings WHERE vendor_id=$1", [vid]);
  const sold = await pool.query("SELECT COUNT(*) FROM bookings WHERE vendor_id=$1 AND payment_status='confirmed'", [vid]);
  const cancelled = await pool.query("SELECT COUNT(*) FROM bookings WHERE vendor_id=$1 AND booking_status='cancelled'", [vid]);
  const hold = await pool.query("SELECT COUNT(*) FROM bookings WHERE vendor_id=$1 AND payment_status='hold'", [vid]);
  const recent = await pool.query("SELECT b.*,gf.flight_number,gf.origin,gf.destination FROM bookings b LEFT JOIN group_flights gf ON b.group_flight_id=gf.id WHERE b.vendor_id=$1 ORDER BY b.created_at DESC LIMIT 5", [vid]);
  res.render('vendor/dashboard', { vendor: req.session.vendor, total: total.rows[0].count, sold: sold.rows[0].count, cancelled: cancelled.rows[0].count, hold: hold.rows[0].count, recent: recent.rows });
});

app.get('/vendor/new-booking', authMiddleware, (req, res) => {
  const categories = [
    { name: 'UMRAH PACKAGE', slug: 'umrah-package', subtitle: 'COMPLETE UMRAH PACKAGE', image: 'https://images.unsplash.com/photo-1591604466107-ec97de577aff?w=400' },
    { name: 'Umrah Tickets', slug: 'umrah-tickets', subtitle: 'Kingdom of Saudi Arabia', image: 'https://images.unsplash.com/photo-1564769625905-50e93615e769?w=400' },
    { name: 'KSA Oneway Groups', slug: 'ksa', subtitle: 'Kingdom of Saudi Arabia', image: 'https://images.unsplash.com/photo-1578895101408-1a36b834405b?w=400' },
    { name: 'UAE Flights', slug: 'uae', subtitle: 'United Arab Emirates', image: 'https://images.unsplash.com/photo-1512453979798-5ea266f8880c?w=400' },
    { name: 'Oman Tours', slug: 'oman', subtitle: 'Sultanate of Oman', image: 'https://images.unsplash.com/photo-1578895101408-1a36b834405b?w=400' },
    { name: 'UK / Europe', slug: 'uk', subtitle: 'United Kingdom & Europe', image: 'https://images.unsplash.com/photo-1513635269975-59663e0ac1ad?w=400' },
  ];
  res.render('vendor/new-booking', { vendor: req.session.vendor, categories });
});

app.get('/vendor/booking-groups/:category', authMiddleware, async (req, res) => {
  const groups = await pool.query("SELECT * FROM booking_groups WHERE category=$1", [req.params.category]);
  for (let g of groups.rows) {
    const f = await pool.query("SELECT * FROM group_flights WHERE booking_group_id=$1 AND status='active' ORDER BY flight_date", [g.id]);
    g.flights = f.rows;
  }
  res.render('vendor/booking-groups', { vendor: req.session.vendor, groups: groups.rows, category: req.params.category });
});

app.get('/vendor/book-now/:flightId', authMiddleware, async (req, res) => {
  const flight = await pool.query("SELECT gf.*,bg.airline_name,bg.sector_origin,bg.sector_destination FROM group_flights gf JOIN booking_groups bg ON gf.booking_group_id=bg.id WHERE gf.id=$1", [req.params.flightId]);
  res.render('vendor/book-now', { vendor: req.session.vendor, flight: flight.rows[0] });
});

app.post('/vendor/book-now/:flightId', authMiddleware, async (req, res) => {
  const { passenger_name, passport_no, contact_mobile, contact_email, adults, children, infants, pnr } = req.body;
  const flight = await pool.query("SELECT * FROM group_flights WHERE id=$1", [req.params.flightId]);
  const f = flight.rows[0];
  const now = new Date();
  const deadline = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  const invoice = 'INV-' + Date.now();
  await pool.query("INSERT INTO bookings (invoice_no,vendor_id,group_flight_id,pnr,passenger_name,passport_no,contact_mobile,contact_email,adults,children,infants,price,reserved_time,cancel_deadline) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
    [invoice, req.session.vendor.id, req.params.flightId, pnr, passenger_name, passport_no, contact_mobile, contact_email, adults||1, children||0, infants||0, f.price_pkr, now, deadline]);
  const html = `<h2 style="color:#E53E3E">New Booking!</h2><p>Invoice: ${invoice}</p><p>Passenger: ${passenger_name}</p><p>Flight: ${f.flight_number}</p><p>Price: ${f.price_pkr} PKR</p><p style="color:red">Pay within 4 hours or booking will be cancelled!</p>`;
  await sendMail(req.session.vendor.email, `New Booking - ${invoice}`, html);
  await sendMail(process.env.ADMIN_EMAIL || 'admin@gmail.com', `New Booking - ${invoice}`, html);
  res.redirect('/vendor/my-tickets');
});

app.get('/vendor/my-tickets', authMiddleware, async (req, res) => {
  const { status, keyword } = req.query;
  let query = "SELECT b.*,gf.flight_number,gf.origin,gf.destination,gf.flight_date FROM bookings b LEFT JOIN group_flights gf ON b.group_flight_id=gf.id WHERE b.vendor_id=$1 AND b.booking_type='ticket'";
  const params = [req.session.vendor.id];
  if (status && status !== 'all') { query += ` AND b.payment_status=$${params.length+1}`; params.push(status); }
  if (keyword) { query += ` AND (b.invoice_no ILIKE $${params.length+1} OR b.pnr ILIKE $${params.length+1} OR b.passenger_name ILIKE $${params.length+1})`; params.push(`%${keyword}%`); }
  query += ' ORDER BY b.created_at DESC';
  const bookings = await pool.query(query, params);
  res.render('vendor/my-tickets', { vendor: req.session.vendor, bookings: bookings.rows, status: status||'all', keyword: keyword||'' });
});

app.get('/vendor/my-umrah', authMiddleware, async (req, res) => {
  const bookings = await pool.query("SELECT * FROM bookings WHERE vendor_id=$1 AND booking_type='umrah' ORDER BY created_at DESC", [req.session.vendor.id]);
  res.render('vendor/my-umrah', { vendor: req.session.vendor, bookings: bookings.rows });
});

app.get('/vendor/bank-accounts', authMiddleware, async (req, res) => {
  const banks = await pool.query("SELECT * FROM bank_accounts");
  res.render('vendor/bank-accounts', { vendor: req.session.vendor, banks: banks.rows });
});

app.get('/vendor/ledger', authMiddleware, async (req, res) => {
  const ledger = await pool.query("SELECT * FROM ledger WHERE vendor_id=$1 ORDER BY date DESC", [req.session.vendor.id]);
  res.render('vendor/ledger', { vendor: req.session.vendor, ledger: ledger.rows });
});

app.get('/vendor/settings', authMiddleware, (req, res) => {
  res.render('vendor/settings', { vendor: req.session.vendor, success: req.flash('success'), error: req.flash('error') });
});

app.post('/vendor/settings', authMiddleware, upload.single('logo'), async (req, res) => {
  const { agency_name, city, mobile, email } = req.body;
  const logo = req.file ? '/uploads/' + req.file.filename : req.session.vendor.logo;
  await pool.query("UPDATE vendors SET agency_name=$1,city=$2,mobile=$3,email=$4,logo=$5 WHERE id=$6", [agency_name, city, mobile, email, logo, req.session.vendor.id]);
  const updated = await pool.query("SELECT * FROM vendors WHERE id=$1", [req.session.vendor.id]);
  req.session.vendor = updated.rows[0];
  req.flash('success', 'Settings updated!');
  res.redirect('/vendor/settings');
});

app.get('/vendor/feedback', authMiddleware, (req, res) => res.render('vendor/feedback', { vendor: req.session.vendor, success: req.flash('success') }));

app.post('/vendor/feedback', authMiddleware, async (req, res) => {
  await pool.query("INSERT INTO feedback (vendor_id,message,rating) VALUES ($1,$2,$3)", [req.session.vendor.id, req.body.message, req.body.rating]);
  req.flash('success', 'Feedback submitted!');
  res.redirect('/vendor/feedback');
});

app.get('/vendor/contact', authMiddleware, (req, res) => res.render('vendor/contact', { vendor: req.session.vendor }));

// ADMIN ROUTES
app.get('/admin/dashboard', authMiddleware, async (req, res) => {
  if (req.session.vendor.role !== 'admin') return res.redirect('/vendor/dashboard');
  const total = await pool.query("SELECT COUNT(*) FROM bookings");
  const vendors = await pool.query("SELECT COUNT(*) FROM vendors WHERE role='vendor'");
  const recent = await pool.query("SELECT b.*,v.agency_name FROM bookings b JOIN vendors v ON b.vendor_id=v.id ORDER BY b.created_at DESC LIMIT 10");
  res.render('admin/dashboard', { vendor: req.session.vendor, total: total.rows[0].count, vendors: vendors.rows[0].count, recent: recent.rows });
});

// Auto cancel cron
cron.schedule('*/5 * * * *', async () => {
  const expired = await pool.query("SELECT b.*,v.email,v.agency_name FROM bookings b JOIN vendors v ON b.vendor_id=v.id WHERE b.payment_status='hold' AND b.cancel_deadline < NOW() AND b.booking_status='active'");
  for (const b of expired.rows) {
    await pool.query("UPDATE bookings SET booking_status='cancelled' WHERE id=$1", [b.id]);
    const html = `<h2 style="color:#E53E3E">Booking Cancelled!</h2><p>Invoice: ${b.invoice_no}</p><p>Your booking has been cancelled due to non-payment within 4 hours.</p>`;
    await sendMail(b.email, `Booking Cancelled - ${b.invoice_no}`, html);
  }
});

// Start
const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
  if (!fs.existsSync('public/uploads')) fs.mkdirSync('public/uploads', { recursive: true });
  await initDB();
  console.log(`Server running on port ${PORT}`);
});
