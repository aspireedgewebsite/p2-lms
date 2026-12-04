import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('../src/lib/prisma.js', () => ({ prisma: {
  session: { findUnique: vi.fn(), updateMany: vi.fn() },
  directEnrollment: { findUnique: vi.fn(), findFirst: vi.fn(), upsert: vi.fn() },
  lesson: { findFirst: vi.fn() },
  course: { findFirst: vi.fn() },
  courseOrder: { create: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  user: { findUniqueOrThrow: vi.fn() },
  certificate: { findUnique: vi.fn(), findMany: vi.fn() },
  auditLog: { create: vi.fn() },
  $transaction: vi.fn(),
} }));
import { prisma } from '../src/lib/prisma.js';
import { app } from '../src/app.js';

const db = prisma as unknown as {
  session: { findUnique: ReturnType<typeof vi.fn> };
  directEnrollment: { findUnique: ReturnType<typeof vi.fn> };
  course: { findFirst: ReturnType<typeof vi.fn> };
};
const courseId = 'b7dc1b53-a4c8-4ae0-9a86-af4d5ee5462c';
const cookie = 'aspireedge_session=test-session';
const orderId = 'b7dc1b53-a4c8-4ae0-9a86-af4d5ee5463c';
const paymentId = 'pay_Staging';
const providerOrderId = 'order_Staging';
const testSecret = 'staging-checkout-secret';
const webhookSecret = 'staging-webhook-secret';
const sign = (value: string, key: string) => createHmac('sha256', key).update(value).digest('hex');

afterEach(() => vi.unstubAllEnvs());

beforeEach(() => {
  vi.resetAllMocks();
  db.session.findUnique.mockResolvedValue({
    userId: 'student-a', tenantId: null, csrfToken: 'known-csrf',
    expiresAt: new Date(Date.now() + 60000),
    user: { platformRole: 'USER', emailVerifiedAt: new Date(), directStudent: { status: 'ACTIVE' } }, tenant: null,
  });
  db.directEnrollment.findUnique.mockResolvedValue(null);
  vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_test_staging');
  vi.stubEnv('RAZORPAY_KEY_SECRET', testSecret);
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', webhookSecret);
});

const studentPost = (path: string) => request(app).post('/api/v1' + path).set('Cookie', cookie).set('X-CSRF-Token', 'known-csrf');

describe('payment authorization', () => {
  it('rejects an invalid checkout signature and never changes access', async () => {
    vi.mocked(prisma.courseOrder.findFirst).mockResolvedValue({ razorpayOrderId: providerOrderId, status: 'PENDING' } as never);
    await studentPost('/payments/razorpay/verify').send({ id: orderId, paymentId, signature: '0'.repeat(64) }).expect(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await request(app).get('/api/v1/academy/student/courses/' + courseId).set('Cookie', cookie).expect(403);
  });

  it('leaves a valid checkout callback pending even if it is submitted twice', async () => {
    vi.mocked(prisma.courseOrder.findFirst).mockResolvedValue({ razorpayOrderId: providerOrderId, status: 'PENDING', courseId } as never);
    const body = { id: orderId, paymentId, signature: sign(providerOrderId + '|' + paymentId, testSecret) };
    await studentPost('/payments/razorpay/verify').send(body).expect(400);
    await studentPost('/payments/razorpay/verify').send(body).expect(400);
    expect(prisma.courseOrder.findFirst).toHaveBeenCalledWith({ where: { id: orderId, userId: 'student-a', paymentMethod: 'RAZORPAY' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await request(app).get('/api/v1/academy/student/courses/' + courseId).set('Cookie', cookie).expect(403);
  });

  it('requires admin role for offline approval', async () => {
    const response = await studentPost('/academy/admin/orders/' + orderId + '/approve').send({}).expect(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('creates an offline request as pending without granting access', async () => {
    vi.mocked(prisma.course.findFirst).mockResolvedValue({ pricePaise: 499900 } as never);
    vi.mocked(prisma.courseOrder.create).mockResolvedValue({ id: orderId, status: 'PENDING' } as never);
    await studentPost('/academy/student/orders').send({ courseId, paymentMethod: 'CASH' }).expect(201);
    expect(prisma.courseOrder.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      userId: 'student-a', courseId, status: 'PENDING', amountPaise: 499900,
    }) });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a signed capture with a different amount', async () => {
    const path = '/api/v1/payments/razorpay/webhook';
    const body = JSON.stringify({ event: 'payment.captured', payload: {
      payment: { entity: { id: paymentId, order_id: providerOrderId, currency: 'INR', status: 'captured', amount: 1 } },
    } });
    vi.mocked(prisma.courseOrder.findUnique).mockResolvedValue({ paymentMethod: 'RAZORPAY', amountPaise: 499900 } as never);
    vi.mocked(prisma.$transaction).mockImplementation(async transaction => typeof transaction === 'function' ? transaction(prisma) : []);
    await request(app).post(path).type('json').set('x-razorpay-signature', sign(body, webhookSecret)).send(body).expect(409);
    expect(prisma.courseOrder.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { razorpayOrderId: providerOrderId } }));
    expect(prisma.courseOrder.updateMany).not.toHaveBeenCalled();
  });

  it('grants access once to the student and course recorded on the captured order', async () => {
    const path = '/api/v1/payments/razorpay/webhook';
    const body = JSON.stringify({ event: 'payment.captured', payload: {
      payment: { entity: { id: paymentId, order_id: providerOrderId, currency: 'INR', status: 'captured', amount: 499900 } },
    } });
    const order = { id: orderId, userId: 'student-a', courseId, paymentMethod: 'RAZORPAY', amountPaise: 499900, course: { tenantId: null, pricePaise: 499900 } };
    vi.mocked(prisma.courseOrder.findUnique)
      .mockResolvedValueOnce({ ...order, status: 'PENDING' } as never)
      .mockResolvedValueOnce({ ...order, status: 'PAID', razorpayPaymentId: paymentId } as never);
    vi.mocked(prisma.courseOrder.updateMany).mockResolvedValue({ count: 1 });
    vi.mocked(prisma.$transaction).mockImplementation(async transaction => typeof transaction === 'function' ? transaction(prisma) : []);
    const capture = (signature: string) => request(app).post(path).type('json').set('x-razorpay-signature', signature).send(body);
    await capture(sign(body, testSecret)).expect(401);
    await capture(sign(body, webhookSecret)).expect(200);
    await capture(sign(body, webhookSecret)).expect(200);
    expect(prisma.directEnrollment.upsert).toHaveBeenCalledOnce();
    expect(prisma.directEnrollment.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId_courseId: { userId: 'student-a', courseId } },
      create: { userId: 'student-a', courseId, source: 'ONLINE_PURCHASE', status: 'ACTIVE' },
    }));
  });
});

describe('direct student enrollment security', () => {
  it('rejects access to paid lessons when not enrolled', async () => {
    const response = await request(app).get(`/api/v1/academy/student/courses/${courseId}`).set('Cookie', cookie);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ACCESS_REQUIRED');
    expect(db.directEnrollment.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId_courseId: { userId: 'student-a', courseId } },
    }));
    expect(db.course.findFirst).not.toHaveBeenCalled();
  });
  it('rejects revoked student enrollment', async () => {
    db.directEnrollment.findUnique.mockResolvedValue({ status: 'REVOKED', progress: [] });
    const response = await request(app).get(`/api/v1/academy/student/courses/${courseId}`).set('Cookie', cookie);
    expect(response.status).toBe(403);
    expect(db.course.findFirst).not.toHaveBeenCalled();
  });
  it('blocks student accounts from platform course creation', async () => {
    const response = await request(app).post('/api/v1/academy/admin/courses')
      .set('Cookie', cookie).set('X-CSRF-Token', 'known-csrf')
      .send({ title: 'Unauthorized course', pricePaise: 1000 });
    expect(response.status).toBe(403);
  });
  it('blocks unauthenticated admin access', async () => {
    db.session.findUnique.mockResolvedValue(null);
    const response = await request(app).get('/api/v1/academy/admin/dashboard');
    expect(response.status).toBe(401);
  });
  it.each(['/academy/admin/dashboard', '/academy/admin/students/' + courseId, '/assessments/admin', '/certificates/admin'])(
    'blocks a student at %s', async path => {
      await request(app).get('/api/v1' + path).set('Cookie', cookie).expect(403);
    },
  );
  it('scopes account profile to the session user', async () => {
    vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({ name: 'Current student' } as never);
    await request(app).get('/api/v1/account/profile?userId=student-b').set('Cookie', cookie).expect(403);
    await request(app).get('/api/v1/account/profile').set('Cookie', cookie).expect(200);
    expect(prisma.user.findUniqueOrThrow).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'student-a' } }));
  });
  it('scopes orders to the session user', async () => {
    vi.mocked(prisma.courseOrder.findMany).mockResolvedValue([]);
    await request(app).get('/api/v1/academy/student/orders?userId=student-b').set('Cookie', cookie).expect(403);
    await request(app).get('/api/v1/academy/student/orders').set('Cookie', cookie).expect(200);
    expect(prisma.courseOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'student-a' }) }));
  });
  it('denies another student’s certificate PDF', async () => {
    vi.mocked(prisma.certificate.findUnique).mockResolvedValue({ userId: 'student-b' } as never);
    await request(app).get('/api/v1/certificates/' + orderId + '/pdf').set('Cookie', cookie).expect(403);
  });
  it('denies progress updates on an inaccessible lesson', async () => {
    vi.mocked(prisma.lesson.findFirst).mockResolvedValue({ courseId } as never);
    await studentPost('/academy/student/lessons/' + orderId + '/complete').send({}).expect(403);
    expect(prisma.directEnrollment.findUnique).toHaveBeenCalledWith({
      where: { userId_courseId: { userId: 'student-a', courseId } },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it.each(['courses', 'students'])('requires typed confirmation to permanently delete %s', async model => {
    db.session.findUnique.mockResolvedValue({
      userId: 'admin', tenantId: null, csrfToken: 'totp:known-csrf', expiresAt: new Date(Date.now() + 60_000),
      user: { platformRole: 'SUPER_ADMIN', emailVerifiedAt: new Date() },
    });
    const path = '/api/v1/academy/admin/' + model + '/' + orderId + '/permanent';
    await request(app).delete(path).set('Cookie', cookie).set('X-CSRF-Token', 'totp:known-csrf').send({ confirmation: 'delete' }).expect(422);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
