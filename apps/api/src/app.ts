import express from 'express';
import path from 'node:path';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import authRoutes from './routes/auth.js';
import devEmailRoutes from './routes/dev-email.js';
import paymentRoutes, { razorpayWebhook } from './routes/payments.js';
import mediaRoutes from './routes/media.js';
import certificateRoutes from './routes/certificates.js';
import assessmentRoutes from './routes/assessments.js';
import accountRoutes from './routes/account.js';
import academyRoutes from './routes/academy.js';
import { loadSession, requireCsrf } from './middleware/auth.js';
import { errorHandler, HttpError } from './lib/http.js';
import { storageEndpoint } from './lib/b2-storage.js';
import { captchaCspSources } from './lib/captcha.js';

export const app = express();
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self "https://checkout.razorpay.com")');
  next();
});
const mediaOrigin = storageEndpoint();
const razorpayApi = 'https://api.razorpay.com';
const captchaSources = captchaCspSources();
const checkoutScripts = [
  "'self'",
  'https://checkout.razorpay.com',
  // The checkout loader can inject this script for risk detection.
  'https://cdn.razorpay.com/static/cx/razorpay-risk-detection/bundle.js',
  ...captchaSources.widget,
];
app.use(helmet({
  contentSecurityPolicy: { directives: {
    styleSrc: ["'self'", ...captchaSources.hcaptcha],
    fontSrc: ["'self'"],
    scriptSrc: checkoutScripts,
    scriptSrcElem: checkoutScripts,
    frameSrc: ["'self'", razorpayApi, ...captchaSources.widget],
    connectSrc: [
      "'self'", razorpayApi, 'https://lumberjack.razorpay.com', 'https://lumberjack-metrics.razorpay.com',
      ...(mediaOrigin ? [mediaOrigin] : []),
      ...captchaSources.hcaptcha,
    ],
    ...(mediaOrigin ? {
      mediaSrc: ["'self'", mediaOrigin],
      imgSrc: ["'self'", 'data:', mediaOrigin],
    } : {}),
  } },
}));
const webOrigin = process.env.WEB_ORIGIN || 'http://localhost:5173';
app.use(cors({ origin: webOrigin, credentials: true }));
app.post('/api/v1/payments/razorpay/webhook', express.raw({ type: 'application/json', limit: '256kb' }), razorpayWebhook);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use('/api/v1/account', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));
const otpLimit = (limit: number) => rateLimit({
  windowMs: 15 * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: { code: 'OTP_RATE_LIMIT', message: 'Too many requests. Please try again later.' } },
});
function authLimit(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}
const accountKey = (body: unknown) => {
  if (!body || typeof body !== 'object' || !('email' in body) || typeof body.email !== 'string') return '';
  return body.email.trim().toLowerCase().slice(0, 254);
};
const authLockout = (limit: number, perAccount: boolean, failedOnly = false) => rateLimit({
  windowMs: authLimit('AUTH_RATE_WINDOW_SECONDS', 900) * 1000,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: failedOnly,
  message: { error: { code: 'AUTH_RATE_LIMIT', message: 'Too many attempts. Please try again later.' } },
  ...(perAccount ? {
    skip: req => !accountKey(req.body),
    keyGenerator: req => accountKey(req.body),
  } : {}),
});
const accountAttempts = authLimit('AUTH_ACCOUNT_FAILURE_LIMIT', 5);
app.use('/api/v1/auth/login', authLockout(authLimit('AUTH_LOGIN_IP_LIMIT', 10), false, true), authLockout(accountAttempts, true, true));
app.use('/api/v1/auth/register', authLockout(authLimit('AUTH_REGISTER_IP_LIMIT', 8), false));
app.use('/api/v1/auth/verify-email', authLockout(authLimit('AUTH_VERIFY_OTP_IP_LIMIT', 10), false), authLockout(accountAttempts, true, true));
app.use('/api/v1/auth/resend-otp', authLockout(authLimit('AUTH_RESEND_OTP_IP_LIMIT', 5), false));
app.use('/api/v1/account/forgot-password', authLockout(authLimit('AUTH_FORGOT_PASSWORD_IP_LIMIT', 5), false));
app.use((req, _res, next) => {
  // Origin validation protects public authentication mutations and supplements CSRF tokens.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin && req.headers.origin !== webOrigin) {
    return next(new HttpError(403, 'ORIGIN_INVALID', 'Request origin not allowed.'));
  }
  next();
});
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'aspireedge-api' }));
app.use(loadSession);
app.use((req, res, next) => {
  if (req.path === '/api/v1/auth/login' || req.path === '/api/v1/auth/invitations/accept') return next();
  return requireCsrf(req, res, next);
});
if (process.env.NODE_ENV === 'development' && process.env.ENABLE_DEV_EMAIL_TEST === 'true') {
  app.use('/api/v1/dev', devEmailRoutes);
}
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/account', accountRoutes);
app.use('/api/v1/media', mediaRoutes);
app.use('/api/v1/certificates', certificateRoutes);
app.use('/api/v1/assessments', assessmentRoutes);
app.use('/api/v1/payments/razorpay', otpLimit(30), paymentRoutes);

app.use('/api/v1/academy', academyRoutes);

if (process.env.NODE_ENV === 'production') {
  const webPath = path.resolve(
    process.cwd(),
    '../../apps/web/dist'
  );

  app.get('/.well-known/security.txt', (_req, res) => {
    res.sendFile(path.join(webPath, '.well-known/security.txt'), { dotfiles: 'allow' });
  });
  app.use(express.static(webPath));

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      return next();
    }

    res.sendFile(path.join(webPath, 'index.html'));
  });
}

app.use((_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Route not found.')));
app.use(errorHandler);

