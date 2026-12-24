/**
 * Additional authentication / authorization API integration tests.
 * Run: MONGO_URI_TEST=mongodb://127.0.0.1:27017/aqarcom_test npm test -- --runTestsByPath tests/auth-permissions.test.js
 * Uses real Express routes, JWTs, bcrypt and MongoDB. Creates and removes only
 * a uniquely named temporary database and storage directory; no production data.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.NODE_ENV = 'test';
process.env.SCHEDULER_ENABLED = 'false';
process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aqarcom-auth-test-'));
process.env.BCRYPT_ROUNDS = '10';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
process.env.JWT_ACCESS_TTL = '1h';
process.env.ACCOUNT_APPROVAL_ROLES = 'property_owner,project_owner,contractor';
process.env.SMTP_HOST = '';
process.env.FCM_SERVICE_ACCOUNT_PATH = '';
process.env.ENFORCE_HTTPS = 'false';

const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const env = require('../src/config/env');
const { User, RefreshToken, Notification } = require('../src/models');

const API = '/api/v1';
const PASSWORD = 'TestPassword42!';
const dbName = 'aqarcom_auth_test_' + crypto.randomBytes(8).toString('hex');
const MONGO = process.env.MONGO_URI_TEST || 'mongodb://127.0.0.1:27017/aqarcom_test';
const users = {};
const headers = token => ({ Authorization: 'Bearer ' + token });
const error = (res, status, code) => {
  expect(res.status).toBe(status);
  expect(res.body.success).toBe(false);
  expect(res.body.error.code).toBe(code);
};
const sign = (id, claims = {}, options = {}, secret = env.jwt.accessSecret) =>
  jwt.sign({ sub: id, typ: 'access', ...claims }, secret, { algorithm: 'HS256', expiresIn: '1h', ...options });
const post = (route, body, token) => {
  const req = request(app).post(API + route).send(body);
  return token ? req.set(headers(token)) : req;
};
const get = (route, token) => {
  const req = request(app).get(API + route);
  return token ? req.set(headers(token)) : req;
};
const refresh = token => post('/auth/refresh', { refreshToken: token });
const remember = d => ({ ...d.user, accessToken: d.accessToken, refreshToken: d.refreshToken });
const accountBody = (role = 'user') => ({
  fullName: 'Authentication Test',
  email: 'auth-' + crypto.randomBytes(8).toString('hex') + '@example.com',
  phone: '+963944000111',
  password: PASSWORD,
  role,
  ...(role === 'contractor' ? { companyName: 'Test Contractor' } : {}),
});
async function register(role = 'user') {
  const body = accountBody(role);
  const res = await post('/auth/register', body);
  expect(res.status).toBe(201);
  return remember(res.body.data);
}
async function fixture(role, status = 'active', verificationStatus = 'none') {
  const u = await register(role === 'admin' ? 'user' : role);
  // Seed the desired account state without weakening production registration.
  await User.updateOne({ _id: u.id }, { role, status, verificationStatus });
  return { ...u, role, status, verificationStatus };
}
const propertyBody = {
  title: 'Authorization test property', propertyType: 'apartment', purpose: 'sale',
  price: 25000, area: 80, city: 'Damascus', latitude: 33.5, longitude: 36.3,
};

jest.setTimeout(30000);
beforeAll(async () => {
  await mongoose.connect(MONGO, { dbName, serverSelectionTimeoutMS: 5000 });
  for (const role of ['user', 'property_owner', 'project_owner', 'contractor', 'admin']) {
    users[role] = await fixture(role);
  }
  users.pending = await fixture('contractor', 'pending');
  users.suspended = await fixture('user', 'suspended');
  users.rejected = await fixture('user', 'rejected');
});
afterAll(async () => {
  try {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) {
      // Allow any in-flight push-notification lookups to finish before cleanup.
      await new Promise(resolve => setImmediate(resolve));
      await mongoose.connection.dropDatabase();
    }
  } finally {
    await mongoose.disconnect();
    fs.rmSync(process.env.STORAGE_DIR, { recursive: true, force: true });
  }
});

describe('Access-token authentication', () => {
  test('a valid access token returns only the current authenticated user', async () => {
    const res = await get('/auth/me', users.user.accessToken);
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(users.user.id);
    for (const field of ['passwordHash', 'failedLoginCount', 'lockUntil', 'deviceTokens']) {
      expect(res.body.data).not.toHaveProperty(field);
    }
  });

  test('missing authorization header is rejected', async () => {
    error(await get('/auth/me'), 401, 'TOKEN_MISSING');
  });

  test('wrong authentication scheme is rejected', async () => {
    error(await request(app).get(API + '/auth/me').set('Authorization', 'Basic abc'), 401, 'TOKEN_MISSING');
  });

  test('empty Bearer token is rejected', async () => {
    error(await request(app).get(API + '/auth/me').set('Authorization', 'Bearer '), 401, 'TOKEN_MISSING');
  });

  test('malformed token is rejected', async () => {
    error(await get('/auth/me', 'not-a-jwt'), 401, 'TOKEN_INVALID');
  });

  test('expired JWT returns TOKEN_EXPIRED', async () => {
    error(await get('/auth/me', sign(users.user.id, {}, { expiresIn: -60 })), 401, 'TOKEN_EXPIRED');
  });

  test('JWT signed with an unrelated key is rejected', async () => {
    error(await get('/auth/me', sign(users.user.id, {}, {}, crypto.randomBytes(32).toString('hex'))), 401, 'TOKEN_INVALID');
  });

  test('JWT with a disallowed algorithm is rejected', async () => {
    error(await get('/auth/me', sign(users.user.id, {}, { algorithm: 'HS384' })), 401, 'TOKEN_INVALID');
  });

  test('signed JWT of a non-access type is rejected', async () => {
    error(await get('/auth/me', sign(users.user.id, { typ: 'refresh' })), 401, 'TOKEN_INVALID');
  });

  test('opaque refresh token cannot be used as access token', async () => {
    error(await get('/auth/me', users.user.refreshToken), 401, 'TOKEN_INVALID');
  });

  test('validly signed JWT for a missing user is rejected', async () => {
    error(await get('/auth/me', sign(new mongoose.Types.ObjectId().toString())), 401, 'TOKEN_INVALID');
  });

  test.each([
    ['suspended', 'ACCOUNT_SUSPENDED'],
    ['rejected', 'ACCOUNT_REJECTED'],
  ])('existing access token for a %s account is denied', async (state, code) => {
    error(await get('/auth/me', users[state].accessToken), 403, code);
  });
});

describe('Registration, login and token lifecycle', () => {
  test('registration cannot inject active status or administrative verification', async () => {
    const res = await post('/auth/register', { ...accountBody('contractor'), status: 'active', verificationStatus: 'verified' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.status).toBe('pending');
    expect(res.body.data.user.verificationStatus).toBe('none');
  });

  test('valid credentials issue Bearer tokens; duplicate email is case-insensitive', async () => {
    const body = accountBody();
    expect((await post('/auth/register', body)).status).toBe(201);
    error(await post('/auth/register', { ...body, email: body.email.toUpperCase() }), 409, 'EMAIL_TAKEN');
    const login = await post('/auth/login', { email: body.email.toUpperCase(), password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.data.tokenType).toBe('Bearer');
    expect(login.body.data.expiresIn).toBeGreaterThan(0);
    expect((await get('/auth/me', login.body.data.accessToken)).status).toBe(200);
  });

  test('unknown email and wrong password have identical public error responses', async () => {
    const wrong = await post('/auth/login', { email: users.user.email, password: 'wrong-password' });
    const unknown = await post('/auth/login', { email: accountBody().email, password: 'wrong-password' });
    error(wrong, 401, 'INVALID_CREDENTIALS');
    error(unknown, 401, 'INVALID_CREDENTIALS');
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  test('logout revokes the refresh token', async () => {
    const u = await register();
    expect((await post('/auth/logout', { refreshToken: u.refreshToken })).status).toBe(200);
    error(await refresh(u.refreshToken), 401, 'REFRESH_INVALID');
  });

  test('expired refresh token is rejected even when its record exists', async () => {
    const u = await register();
    await RefreshToken.updateOne({ user: u.id }, { expiresAt: new Date(Date.now() - 60000) });
    error(await refresh(u.refreshToken), 401, 'REFRESH_INVALID');
  });

  test('refresh token is rejected after account suspension', async () => {
    const u = await register();
    await User.updateOne({ _id: u.id }, { status: 'suspended' });
    error(await refresh(u.refreshToken), 401, 'REFRESH_INVALID');
  });

  test('wrong current password cannot change the password', async () => {
    const u = await register();
    error(await post('/auth/change-password', { currentPassword: 'wrong', newPassword: 'NewPassword42!' }, u.accessToken), 400, 'WRONG_PASSWORD');
    expect((await post('/auth/login', { email: u.email, password: PASSWORD })).status).toBe(200);
  });

  test('password change revokes old refresh tokens and rejects the old password', async () => {
    const u = await register();
    const res = await post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'NewPassword42!' }, u.accessToken);
    expect(res.status).toBe(200);
    error(await refresh(u.refreshToken), 401, 'REFRESH_INVALID');
    error(await post('/auth/login', { email: u.email, password: PASSWORD }), 401, 'INVALID_CREDENTIALS');
    expect((await post('/auth/login', { email: u.email, password: 'NewPassword42!' })).status).toBe(200);
  });

  test('profile patch cannot change role, approval status or verification by overposting', async () => {
    const res = await request(app).patch(API + '/auth/me').set(headers(users.user.accessToken))
      .send({ fullName: 'Updated Test User', role: 'admin', status: 'suspended', verificationStatus: 'verified' });
    expect(res.status).toBe(200);
    expect(res.body.data.fullName).toBe('Updated Test User');
    expect(res.body.data.role).toBe('user');
    expect(res.body.data.status).toBe('active');
    expect(res.body.data.verificationStatus).toBe('none');
  });
});

describe('Route authorization, account state and ownership', () => {
  test.each([
    ['user', 403, 403, 403, 403],
    ['property_owner', 403, 200, 403, 403],
    ['project_owner', 403, 403, 200, 403],
    ['contractor', 403, 403, 200, 200],
    ['admin', 200, 200, 200, 403],
  ])('%s role has only its expected route permissions', async (role, admin, property, tender, bid) => {
    for (const [route, status] of [['/admin/stats', admin], ['/properties/mine', property], ['/tenders', tender], ['/bids/mine', bid]]) {
      const res = await get(route, users[role].accessToken);
      expect(res.status).toBe(status);
      if (status === 403) error(res, status, 'FORBIDDEN');
    }
  });

  test('ordinary user cannot claim admin role in a signed token', async () => {
    error(await get('/admin/stats', sign(users.user.id, { role: 'admin' })), 403, 'FORBIDDEN');
  });

  test('pending contractor can access verification but cannot enter B2B or submit bids', async () => {
    expect((await get('/verification/me', users.pending.accessToken)).status).toBe(200);
    error(await get('/tenders', users.pending.accessToken), 403, 'ACCOUNT_PENDING_APPROVAL');
    error(await post('/tenders/' + new mongoose.Types.ObjectId() + '/bids', { totalPrice: 100, durationDays: 10 }, users.pending.accessToken), 403, 'ACCOUNT_PENDING_APPROVAL');
  });

  test('active but unverified contractor is denied bidding', async () => {
    error(await post('/tenders/' + new mongoose.Types.ObjectId() + '/bids', { totalPrice: 100, durationDays: 10 }, users.contractor.accessToken), 403, 'CONTRACTOR_NOT_VERIFIED');
  });

  test('non-admin cannot approve a pending account', async () => {
    error(await post('/admin/users/' + users.pending.id + '/approve', {}, users.user.accessToken), 403, 'FORBIDDEN');
    expect((await User.findById(users.pending.id)).status).toBe('pending');
  });

  test('role change applies to an existing access token and revokes refresh token', async () => {
    const u = await fixture('property_owner');
    expect((await get('/properties/mine', u.accessToken)).status).toBe(200);
    expect((await post('/admin/users/' + u.id + '/role', { role: 'user', reason: 'Test role change' }, users.admin.accessToken)).status).toBe(200);
    error(await get('/properties/mine', u.accessToken), 403, 'FORBIDDEN');
    error(await refresh(u.refreshToken), 401, 'REFRESH_INVALID');
  });

  test('another property owner cannot delete a listing; its owner can', async () => {
    const other = await fixture('property_owner');
    const created = await post('/properties', propertyBody, users.property_owner.accessToken);
    expect(created.status).toBe(201);
    const route = API + '/properties/' + created.body.data.id;
    error(await request(app).delete(route).set(headers(other.accessToken)), 403, 'NOT_PROPERTY_OWNER');
    expect((await request(app).delete(route).set(headers(users.property_owner.accessToken))).status).toBe(200);
  });

  test('one user cannot mark another user’s notification as read', async () => {
    const note = await Notification.create({ user: users.user.id, type: 'account_approved', title: 'Test', body: 'Test' });
    error(await post('/notifications/' + note.id + '/read', {}, users.property_owner.accessToken), 404, 'NOTIFICATION_NOT_FOUND');
    expect((await Notification.findById(note.id)).readAt).toBeUndefined();
    expect((await post('/notifications/' + note.id + '/read', {}, users.user.accessToken)).status).toBe(200);
    expect((await Notification.findById(note.id)).readAt).toBeInstanceOf(Date);
  });
});
