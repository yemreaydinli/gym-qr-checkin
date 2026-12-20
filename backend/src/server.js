require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const { generalLimiter } = require('./middleware/rateLimiter');
const { errorHandler } = require('./middleware/errorHandler');
const { initSocket } = require('./socket');

const authRoutes = require('./routes/auth.routes');
const gymRoutes = require('./routes/gym.routes');
const memberRoutes = require('./routes/member.routes');
const checkinRoutes = require('./routes/checkin.routes');

const app = express();
const server = http.createServer(app);

const rawOrigins = process.env.CLIENT_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173';
const allowedOrigins = rawOrigins
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const corsOrigin = allowedOrigins.includes('*') ? true : allowedOrigins;

const io = new Server(server, {
  cors: {
    origin: corsOrigin,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});
initSocket(io);

// ---- Güvenlik middleware'leri ----
// Farklı porttaki frontend'in /uploads altındaki üye fotoğraflarını yükleyebilmesi için cross-origin izin verilir.
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(cors({ origin: corsOrigin, credentials: true }));
app.use(express.json({ limit: '2mb' }));
app.use(generalLimiter);

// Yüklenen fotoğraflar (statik)
const uploadsDir = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });
app.use('/uploads', express.static(uploadsDir));

// ---- Sağlık kontrolü ----
app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// ---- Route'lar ----
app.use('/api/auth', authRoutes);
app.use('/api/gyms', gymRoutes);
app.use('/api/members', memberRoutes);
app.use('/api/checkins', checkinRoutes);

// ---- 404 ----
app.use((req, res) => res.status(404).json({ error: 'Uç nokta bulunamadı.' }));

// ---- Merkezi hata yakalayıcı ----
app.use(errorHandler);

if (require.main === module) {
  const PORT = process.env.PORT || 4000;
  server.listen(PORT, () => {
    console.log(`🏋️  QR Gym backend ${PORT} portunda çalışıyor (${process.env.NODE_ENV || 'development'})`);
  });
}

module.exports = { app, server, io };
