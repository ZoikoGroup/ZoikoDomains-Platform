import { readFileSync } from 'node:fs';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  CreateOrderRequestSchema,
  CreateQuoteRequestSchema,
  ForgotPasswordEmailSchema,
  LoginRequestSchema,
  OtpVerificationSchema,
  ResetPasswordSchema,
  SignupAccountSchema,
  SignupProfileSchema,
  UpdateProfileSchema,
  type AuthUser,
} from '@zoiko/shared';
import { z } from 'zod';
import { ProblemError } from './services/errors.js';
import type { AuthService } from './services/auth-service.js';
import type { DomainService } from './services/domain-service.js';

const SESSION_COOKIE = 'zoiko_session';

const indexHtmlUrl = new URL('../public/index.html', import.meta.url);
const loadIndexHtml = () => readFileSync(indexHtmlUrl, 'utf8');
const cachedIndexHtml = loadIndexHtml();

const registerBody = z.object({
  domainName: z.string().min(1).max(300),
  years: z.number().int().min(1).max(10).default(1),
  expectedPriceMinor: z.number().int().nonnegative(),
  currency: z.string().length(3).default('USD'),
});

const availabilityQuery = z.object({
  names: z.string().min(1).transform((s) => s.split(',').map((n) => n.trim()).filter(Boolean)),
});

const signupBody = z.object({
  account: SignupAccountSchema,
  profile: SignupProfileSchema,
});

const verifyOtpBody = z.object({
  email: z.string().trim().email(),
  code: OtpVerificationSchema.shape.code,
});

const completeTwoFactorBody = z.object({
  twoFactorEnabled: z.boolean(),
  twoFactorMethod: z.enum(['authenticator', 'sms']).optional(),
});

const confirmResetBody = z.object({
  email: ForgotPasswordEmailSchema.shape.email,
  code: OtpVerificationSchema.shape.code,
  password: ResetPasswordSchema.shape.password,
  confirmPassword: ResetPasswordSchema.shape.confirmPassword,
});

const domainSettingsBody = z.object({
  autoRenew: z.boolean().optional(),
  registrarLock: z.boolean().optional(),
  dnssecEnabled: z.boolean().optional(),
  privacyEnabled: z.boolean().optional(),
});

function readCookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

function setSessionCookie(reply: FastifyReply, rawToken: string, maxAgeSec: number, isProd: boolean) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isProd) parts.push('Secure');
  reply.header('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(reply: FastifyReply, isProd: boolean) {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isProd) parts.push('Secure');
  reply.header('Set-Cookie', parts.join('; '));
}

function requireIdempotencyKey(req: FastifyRequest): string {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
    throw new ProblemError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (8–128 chars)');
  }
  return key;
}

export function buildApp(
  service: DomainService,
  authService: AuthService,
  opts: { logger?: boolean; isProduction?: boolean } = {},
): FastifyInstance {
  const isProd = opts.isProduction ?? process.env.NODE_ENV === 'production';

  const app = Fastify({
    logger: opts.logger
      ? {
          redact: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.headers["idempotency-key"]',
          ],
        }
      : false,
  });

  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (origin) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Access-Control-Allow-Credentials', 'true');
      reply.header('Vary', 'Origin');
    } else {
      reply.header('Access-Control-Allow-Origin', '*');
    }
    reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    reply.header('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key');
    if (req.method === 'OPTIONS') {
      return reply.code(204).send();
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ProblemError) {
      return reply.status(err.status).type('application/problem+json').send({
        type: `https://zoikodomains.com/problems/${err.code.toLowerCase()}`,
        title: err.code,
        status: err.status,
        detail: err.message,
        instance: req.url,
        ...err.extra,
      });
    }
    if (err instanceof z.ZodError) {
      return reply.status(422).type('application/problem+json').send({
        type: 'https://zoikodomains.com/problems/validation_error',
        title: 'VALIDATION_ERROR',
        status: 422,
        detail: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
        instance: req.url,
      });
    }
    const fastifyStatus = (err as { statusCode?: number }).statusCode;
    if (typeof fastifyStatus === 'number' && fastifyStatus >= 400 && fastifyStatus < 500) {
      return reply.status(fastifyStatus).type('application/problem+json').send({
        type: 'https://zoikodomains.com/problems/bad_request',
        title: 'BAD_REQUEST',
        status: fastifyStatus,
        detail: err instanceof Error ? err.message : 'Bad request',
        instance: req.url,
      });
    }
    req.log.error(err);
    return reply.status(500).type('application/problem+json').send({
      type: 'about:blank',
      title: 'INTERNAL_ERROR',
      status: 500,
      detail: 'Unexpected error',
      instance: req.url,
    });
  });

  async function requireSession(req: FastifyRequest, requireCompletedOnboarding = true): Promise<AuthUser> {
    const token = readCookie(req, SESSION_COOKIE);
    const user = await authService.getSessionUser(token);
    if (!user || !user.emailVerified) {
      throw new ProblemError(401, 'AUTHENTICATION_REQUIRED', 'Sign in with a verified account to continue');
    }
    if (requireCompletedOnboarding && !user.onboardingCompleted) {
      throw new ProblemError(403, 'ONBOARDING_INCOMPLETE', 'Complete account onboarding before continuing');
    }
    return user;
  }

  app.get('/', async (_req, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .send(isProd ? cachedIndexHtml : loadIndexHtml()),
  );

  app.get('/health', async () => ({ status: 'ok' }));

  app.get('/api', async () => ({
    service: 'Zoiko Domains API',
    registrar: 'Wholesale registrar sandbox',
    endpoints: {
      health: 'GET /health',
      catalog: 'GET /v1/catalog/tlds',
      availability: 'GET /v1/domains/availability?names=example.com,example.net',
      auth: 'POST /v1/auth/signup, /v1/auth/login, /v1/auth/logout, GET /v1/auth/me',
      quotes: 'POST /v1/quotes, GET /v1/quotes/:id',
      orders: 'POST /v1/orders, GET /v1/orders, GET /v1/orders/:id',
      domains: 'GET /v1/domains, GET /v1/domains/:id, PATCH /v1/domains/:id/settings',
      operations: 'GET /v1/operations, GET /v1/operations/:id, POST /v1/operations/:id/reconcile',
      notifications: 'GET /v1/notifications, POST /v1/notifications/:id/read, POST /v1/notifications/read-all',
    },
  }));

  // --- Auth endpoints ---
  app.post('/v1/auth/signup', async (req, reply) => {
    const parsed = signupBody.parse(req.body);
    const result = await authService.startSignup(parsed);
    return reply.status(201).send(result);
  });

  app.post('/v1/auth/signup/resend-otp', async (req) => {
    const { email } = ForgotPasswordEmailSchema.parse(req.body);
    return authService.resendSignupOtp(email);
  });

  app.post('/v1/auth/signup/verify-otp', async (req, reply) => {
    const parsed = verifyOtpBody.parse(req.body);
    const { user, rawToken, maxAgeSec } = await authService.verifySignupOtp(parsed.email, parsed.code);
    setSessionCookie(reply, rawToken, maxAgeSec, isProd);
    return { user };
  });

  app.post('/v1/auth/signup/complete', async (req) => {
    const sessionUser = await requireSession(req, false);
    const parsed = completeTwoFactorBody.parse(req.body);
    const user = await authService.completeTwoFactorSetup(sessionUser.userId, parsed);
    return { user };
  });

  app.post('/v1/auth/login', async (req, reply) => {
    const parsed = LoginRequestSchema.parse(req.body);
    const { user, rawToken, maxAgeSec } = await authService.login(parsed);
    setSessionCookie(reply, rawToken, maxAgeSec, isProd);
    return { user };
  });

  app.post('/v1/auth/logout', async (req, reply) => {
    const token = readCookie(req, SESSION_COOKIE);
    await authService.revokeSession(token);
    clearSessionCookie(reply, isProd);
    return { ok: true };
  });

  app.get('/v1/auth/me', async (req) => {
    const token = readCookie(req, SESSION_COOKIE);
    const user = await authService.getSessionUser(token);
    if (!user || !user.emailVerified) {
      return { authenticated: false, user: null };
    }
    return { authenticated: true, user };
  });

  app.patch('/v1/auth/profile', async (req) => {
    const user = await requireSession(req);
    const parsed = UpdateProfileSchema.parse(req.body);
    const updated = await authService.updateProfile(user.userId, parsed);
    return { user: updated };
  });

  app.post('/v1/auth/password-reset/request', async (req) => {
    const { email } = ForgotPasswordEmailSchema.parse(req.body);
    return authService.requestPasswordReset(email);
  });

  app.post('/v1/auth/password-reset/verify', async (req) => {
    const parsed = verifyOtpBody.parse(req.body);
    const valid = await authService.verifyPasswordResetOtp(parsed.email, parsed.code);
    return { valid };
  });

  app.post('/v1/auth/password-reset/confirm', async (req, reply) => {
    const parsed = confirmResetBody.parse(req.body);
    await authService.confirmPasswordReset(parsed);
    clearSessionCookie(reply, isProd);
    return { ok: true };
  });

  // --- Public catalog & availability ---
  app.get('/v1/catalog/tlds', async () => ({
    extensions: service.listCatalog(),
  }));

  app.get('/v1/domains/availability', async (req) => {
    const { names } = availabilityQuery.parse(req.query);
    if (names.length > 50) throw new ProblemError(422, 'TOO_MANY_NAMES', 'Check at most 50 names at once');
    return { results: await service.checkAvailability(names), checkedAt: new Date().toISOString() };
  });

  // --- Authenticated Quotes & Checkout Orders ---
  app.post('/v1/quotes', async (req, reply) => {
    const user = await requireSession(req);
    const body = CreateQuoteRequestSchema.parse(req.body);
    const quote = await service.createQuote({
      tenantId: user.tenantId,
      userId: user.userId,
      domainName: body.domainName,
      operation: body.operation,
      years: body.years,
    });
    return reply.status(201).send({ quote });
  });

  app.get<{ Params: { id: string } }>('/v1/quotes/:id', async (req) => {
    const user = await requireSession(req);
    const quote = await service.getQuote(user.tenantId, req.params.id);
    return { quote };
  });

  app.post('/v1/orders', async (req, reply) => {
    const user = await requireSession(req);
    const key = requireIdempotencyKey(req);
    const body = CreateOrderRequestSchema.parse(req.body);
    const { order, operation, replayed } = await service.createOrderFromQuote({
      tenantId: user.tenantId,
      userId: user.userId,
      idempotencyKey: key,
      quoteId: body.quoteId,
      acceptedTerms: body.acceptedTerms,
      autoRenew: body.autoRenew,
    });
    const status = !replayed && order.fulfillmentState === 'CONFIRMED' ? 201 : 200;
    return reply
      .status(status)
      .header('Location', `/v1/orders/${order.orderId}`)
      .send({ order, operation: publicOp(operation), replayed });
  });

  app.get('/v1/orders', async (req) => {
    const user = await requireSession(req);
    return { orders: await service.listOrders(user.tenantId) };
  });

  app.get<{ Params: { id: string } }>('/v1/orders/:id', async (req) => {
    const user = await requireSession(req);
    const order = await service.getOrder(user.tenantId, req.params.id);
    const operation = order.operationId
      ? publicOp(await service.getOperation(user.tenantId, order.operationId))
      : null;
    return { order, operation };
  });

  // --- Authenticated Domains, Settings & Operations ---
  app.post('/v1/domains/registrations', async (req, reply) => {
    const user = await requireSession(req);
    const key = requireIdempotencyKey(req);
    const body = registerBody.parse(req.body);
    const { operation, replayed } = await service.register({
      tenantId: user.tenantId,
      idempotencyKey: key,
      ...body,
    });
    const status = operation.state === 'CONFIRMED' && !replayed ? 201 : 200;
    return reply
      .status(status)
      .header('Location', `/v1/operations/${operation.operationId}`)
      .send(publicOp(operation));
  });

  app.get('/v1/domains', async (req) => {
    const user = await requireSession(req);
    return { domains: await service.listDomains(user.tenantId) };
  });

  app.get<{ Params: { id: string } }>('/v1/domains/:id', async (req) => {
    const user = await requireSession(req);
    const domain = await service.getDomain(user.tenantId, req.params.id);
    return { domain };
  });

  app.patch<{ Params: { id: string } }>('/v1/domains/:id/settings', async (req) => {
    const user = await requireSession(req);
    const patch = domainSettingsBody.parse(req.body);
    const domain = await service.updateDomainSettings(user.tenantId, req.params.id, patch);
    return { domain };
  });

  app.get('/v1/operations', async (req) => {
    const user = await requireSession(req);
    const operations = await service.listOperations(user.tenantId);
    return { operations: operations.map(publicOp) };
  });

  app.get<{ Params: { id: string } }>('/v1/operations/:id', async (req) => {
    const user = await requireSession(req);
    return publicOp(await service.getOperation(user.tenantId, req.params.id));
  });

  app.post<{ Params: { id: string } }>('/v1/operations/:id/reconcile', async (req) => {
    const user = await requireSession(req);
    return publicOp(await service.reconcile(user.tenantId, req.params.id));
  });

  // --- Authenticated Notifications ---
  app.get('/v1/notifications', async (req) => {
    const user = await requireSession(req);
    return { notifications: await service.listNotifications(user.tenantId) };
  });

  app.post<{ Params: { id: string } }>('/v1/notifications/:id/read', async (req) => {
    const user = await requireSession(req);
    const notification = await service.markNotificationRead(user.tenantId, req.params.id);
    return { notification };
  });

  app.post('/v1/notifications/read-all', async (req) => {
    const user = await requireSession(req);
    await service.markAllNotificationsRead(user.tenantId);
    return { ok: true };
  });

  // Operator debug endpoint (development/test only).
  if (!isProd) {
    app.get('/v1/registrar/domains', async () => ({
      domains: await service.listRegistrarDomains(),
    }));
  }

  return app;
}

/** Customer-safe view: no request hash or internal account ids. */
function publicOp(op: import('./store/types.js').Operation) {
  return {
    id: op.operationId,
    action: op.action,
    domainName: op.nameALabel,
    domainId: op.domainId,
    state: op.state,
    reason: op.reason,
    years: op.years,
    price: { amountMinor: op.priceMinor, currency: op.currency },
    nextAction: op.state === 'UNKNOWN_OUTCOME' || op.state === 'SUBMITTING' ? 'RECONCILE' : null,
    version: op.version,
    createdAt: op.createdAt,
    updatedAt: op.updatedAt,
  };
}
