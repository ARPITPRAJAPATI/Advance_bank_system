const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const cors = require('cors');

const authRouter = require('./routes/auth.route');
const accountRouter = require('./routes/account.route');
const transactionRouter = require('./routes/transaction.route');
const auditRouter = require('./routes/audit.route');
const aiRouter = require('./routes/ai.route');

const app = express();

// Security headers (X-Content-Type-Options, X-Frame-Options, HSTS, etc.)
app.use(helmet());

// Strict CORS allowlist (never reflect arbitrary origins with credentials)
const allowedOrigins = (
  process.env.ALLOWED_ORIGINS ||
  'http://localhost:5173,http://localhost:3000,http://127.0.0.1:5173'
)
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Allow same-origin / server-to-server requests (no Origin header) or allowlisted web origins
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Origin not allowed by CORS policy'));
    },
    credentials: true
  })
);

app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl || req.url}`);

  if (req.body && Object.keys(req.body).length > 0) {
    const sanitizedBody = { ...req.body };
    const sensitiveFields = ['password', 'token', 'jwt', 'cvv', 'pin', 'otp'];

    sensitiveFields.forEach((field) => {
      if (sanitizedBody[field]) {
        sanitizedBody[field] = '[REDACTED]';
      }
    });

    console.log('SANITIZED BODY:', sanitizedBody);
  }
  next();
});

app.use('/api/auth', authRouter);
app.use('/api/accounts', accountRouter);
app.use('/api/account', accountRouter);
app.use('/api/transaction', transactionRouter);
app.use('/api/transactions', transactionRouter);
app.use('/api/audit-logs', auditRouter);
app.use('/api/ai', aiRouter);

// Generic error handler so CORS or malformed JSON never leaks stack traces to clients
app.use((err, _req, res, _next) => {
  console.error('Unhandled middleware error:', err.message);
  if (err.message && err.message.includes('CORS')) {
    return res.status(403).json({ message: 'CORS policy violation' });
  }
  return res.status(err.status || 500).json({ message: 'Internal server error' });
});

module.exports = app;
