// Owned by B. Dashboard sign-in: users, password hashing, signed session cookies, role checks.
// No new packages: passwords use Node's scrypt, sessions are HMAC-signed tokens in an httpOnly cookie.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import mongoose from 'mongoose';
import { DashboardUser, Setting, DASHBOARD_ROLES } from '../db/models.js';
import { loadVillages } from '../receptionist/messages.js';
import { config } from '../../shared/config.js';

const scrypt = promisify(crypto.scrypt);
export const COOKIE = 'pr_session';
const SESSION_HOURS = 12;
const MIN_PASSWORD = 8;

// ---------- passwords ----------

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scrypt(String(password), salt, 64)).toString('hex');
  return { passwordHash: hash, passwordSalt: salt };
}

async function passwordMatches(user, password) {
  const hash = await scrypt(String(password ?? ''), user.passwordSalt, 64);
  const stored = Buffer.from(user.passwordHash, 'hex');
  return stored.length === hash.length && crypto.timingSafeEqual(stored, hash);
}

export const randomPassword = () => crypto.randomBytes(9).toString('base64url'); // 12 characters

/** Creates a dashboard user. Throws a readable Error on bad input. */
export async function createUser({ username, password, role, village, name }) {
  const u = String(username ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(u)) throw new Error('Username: 3-32 letters, numbers, dot, dash or underscore');
  if (!DASHBOARD_ROLES.includes(role)) throw new Error(`Role must be one of: ${DASHBOARD_ROLES.join(', ')}`);
  if (String(password ?? '').length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters`);
  if (role === 'vet' && !loadVillages().some((v) => v.name === village)) throw new Error('A vet needs a village from villages.json');
  if (await DashboardUser.exists({ username: u })) throw new Error('That username is taken');
  return DashboardUser.create({ username: u, name, role, village: role === 'vet' ? village : undefined, ...(await hashPassword(password)) });
}

// ---------- signed sessions ----------

let secretCache = null;
/** The signing secret: random, created once and kept in the database (so no new env variable is needed). */
async function secret() {
  if (secretCache) return secretCache;
  let s = await Setting.findOne({ key: 'sessionSecret' }).lean();
  if (!s) {
    try {
      s = await Setting.create({ key: 'sessionSecret', value: crypto.randomBytes(32).toString('hex') });
    } catch {
      s = await Setting.findOne({ key: 'sessionSecret' }).lean(); // created by a parallel request
    }
  }
  secretCache = s.value;
  return secretCache;
}
export const resetSecretCache = () => { secretCache = null; }; // tests

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (data, key) => crypto.createHmac('sha256', key).update(data).digest('base64url');

async function makeToken(user) {
  const payload = b64({ uid: String(user._id), exp: Date.now() + SESSION_HOURS * 3600 * 1000 });
  return `${payload}.${sign(payload, await secret())}`;
}

async function readToken(token) {
  const [payload, sig] = String(token ?? '').split('.');
  if (!payload || !sig) return null;
  const expected = sign(payload, await secret());
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

function cookieValue(req, name) {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

const cookieOptions = () => ({
  httpOnly: true, // page scripts cannot read it
  sameSite: 'lax',
  secure: config.publicBaseUrl.startsWith('https://'),
  path: '/',
  maxAge: SESSION_HOURS * 3600 * 1000,
});

export const publicUser = (u) => ({ id: u._id, username: u.username, name: u.name ?? null, role: u.role, village: u.village ?? null });

// ---------- middleware ----------

/** Loads the signed-in user into req.user (or leaves it unset). Never rejects. */
export async function loadUser(req, res, next) {
  const data = await readToken(cookieValue(req, COOKIE));
  if (data && mongoose.isValidObjectId(data.uid)) {
    const user = await DashboardUser.findById(data.uid).lean();
    if (user?.active) req.user = user;
  }
  next();
}

/** requireRole('admin', 'vet') -> 401 when not signed in, 403 when the role is not allowed. */
export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  if (roles.length && !roles.includes(req.user.role) && !judgeMayRead(req, roles)) return res.status(403).json({ error: 'Your account cannot see this' });
  next();
};

// A judge (view-only) may read whatever an admin may read, except the accounts list (any case: Express also answers /api/Users). Never a change:
// no demo reset, no user management (every one of those is a POST or DELETE).
const judgeMayRead = (req, roles) =>
  req.user.role === 'judge' && roles.includes('admin') && req.method === 'GET' && !/^\/api\/users/i.test(req.originalUrl);

/** A vet only sees their own village. Returns the village to force, or null for everyone else. */
export const villageScope = (req) => (req.user?.role === 'vet' ? req.user.village : null);

// ---------- rate limits (in memory: fine for one server) ----------

export function rateLimit({ windowMs, max, key }) {
  const hits = new Map();
  return (req, res, next) => {
    const k = key(req);
    const now = Date.now();
    const h = (hits.get(k) ?? []).filter((t) => now - t < windowMs);
    if (h.length >= max) {
      res.set('Retry-After', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: 'Too many attempts. Please wait and try again.' });
    }
    h.push(now);
    hits.set(k, h);
    if (hits.size > 10000) hits.clear(); // keep memory bounded
    next();
  };
}

// Sign-in: only FAILED attempts count (10 per 15 minutes per address + username); success clears them,
// so a busy vet signing in many times is never locked out.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;
const loginFails = new Map();
const loginKey = (req) => `${req.ip}|${String(req.body?.username ?? '').trim().toLowerCase()}`;
const recentFails = (k) => (loginFails.get(k) ?? []).filter((t) => Date.now() - t < LOGIN_WINDOW_MS);
function loginLimit(req, res, next) {
  if (recentFails(loginKey(req)).length >= LOGIN_MAX_FAILS) {
    res.set('Retry-After', String(LOGIN_WINDOW_MS / 1000));
    return res.status(429).json({ error: 'Too many wrong attempts. Please wait 15 minutes and try again.' });
  }
  next();
}
function noteLoginFailure(req) {
  const k = loginKey(req);
  loginFails.set(k, [...recentFails(k), Date.now()]);
  if (loginFails.size > 10000) loginFails.clear();
}
export const resetLoginLimits = () => loginFails.clear(); // tests

// ---------- routes: /api/auth/* and /api/users/* ----------

export const authRouter = express.Router();

authRouter.post('/auth/login', loginLimit, async (req, res) => {
  const { username, password } = req.body ?? {};
  const user = await DashboardUser.findOne({ username: String(username ?? '').trim().toLowerCase() });
  // Same answer for "no such user" and "wrong password", so usernames cannot be probed.
  if (!user || !user.active || !(await passwordMatches(user, password))) {
    noteLoginFailure(req);
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  loginFails.delete(loginKey(req));
  user.lastLoginAt = new Date();
  user.resetRequestedAt = undefined; // signed in, so no longer stuck
  await user.save();
  res.cookie(COOKIE, await makeToken(user), cookieOptions());
  res.json({ user: publicUser(user) });
});

// "Forgot password?" on the sign-in page. Accounts have no email or phone, so nothing is sent: the request
// shows up for the admins on the Accounts page. Same answer whether or not the username exists.
const forgotLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 5, key: (req) => req.ip });
authRouter.post('/auth/forgot', forgotLimit, async (req, res) => {
  const username = String(req.body?.username ?? '').trim().toLowerCase();
  if (!username) return res.status(400).json({ error: 'Type your username' });
  await DashboardUser.updateOne({ username, active: true }, { $set: { resetRequestedAt: new Date() } });
  res.json({ ok: true });
});

authRouter.post('/auth/logout', (req, res) => {
  res.clearCookie(COOKIE, { ...cookieOptions(), maxAge: undefined });
  res.json({ ok: true });
});

authRouter.get('/auth/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  res.json({ user: publicUser(req.user) });
});

// Any signed-in user changes their own password (needs the current one; wrong tries count as failed sign-ins).
authRouter.post('/auth/password', loginLimit, async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  // The judges' login is shared: nobody may change its password and lock the others out.
  if (req.user.role === 'judge') return res.status(403).json({ error: 'The judges\' login is view-only' });
  const { currentPassword, newPassword } = req.body ?? {};
  const user = await DashboardUser.findById(req.user._id);
  req.body = { ...req.body, username: user?.username }; // the failed-attempt counter is per username
  if (!user || !(await passwordMatches(user, currentPassword))) {
    noteLoginFailure(req);
    return res.status(400).json({ error: 'Your current password is not right' });
  }
  if (String(newPassword ?? '').length < MIN_PASSWORD) return res.status(400).json({ error: `New password must be at least ${MIN_PASSWORD} characters` });
  if (newPassword === currentPassword) return res.status(400).json({ error: 'Choose a password different from the current one' });
  Object.assign(user, await hashPassword(newPassword), { resetRequestedAt: undefined });
  await user.save();
  res.json({ ok: true });
});

// User management (admins only).
authRouter.get('/users', requireRole('admin'), async (req, res) => {
  const users = await DashboardUser.find().sort({ role: 1, username: 1 }).lean();
  res.json(users.map((u) => ({ ...publicUser(u), active: u.active, lastLoginAt: u.lastLoginAt ?? null, resetRequestedAt: u.resetRequestedAt ?? null })));
});

authRouter.post('/users', requireRole('admin'), async (req, res) => {
  const { username, role, village, name } = req.body ?? {};
  const password = req.body?.password || randomPassword();
  try {
    const u = await createUser({ username, password, role, village, name });
    // The password is shown once, to the admin who created the account.
    res.status(201).json({ user: publicUser(u), password: req.body?.password ? undefined : password });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

authRouter.post('/users/:id/active', requireRole('admin'), async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'bad id' });
  if (String(req.params.id) === String(req.user._id)) return res.status(400).json({ error: 'You cannot switch off your own account' });
  const u = await DashboardUser.findByIdAndUpdate(req.params.id, { $set: { active: Boolean(req.body?.active) } }, { returnDocument: 'after' });
  if (!u) return res.status(404).json({ error: 'user not found' });
  res.json({ user: { ...publicUser(u), active: u.active } });
});

authRouter.post('/users/:id/password', requireRole('admin'), async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'bad id' });
  const password = req.body?.password || randomPassword();
  if (password.length < MIN_PASSWORD) return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters` });
  const u = await DashboardUser.findByIdAndUpdate(req.params.id, { $set: await hashPassword(password), $unset: { resetRequestedAt: 1 } }, { returnDocument: 'after' });
  if (!u) return res.status(404).json({ error: 'user not found' });
  res.json({ ok: true, password: req.body?.password ? undefined : password });
});

// Removes an account for good. Only one that is already switched off, so nobody is removed by a single click.
authRouter.delete('/users/:id', requireRole('admin'), async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'bad id' });
  const gone = await DashboardUser.findOneAndDelete({ _id: req.params.id, active: false });
  if (gone) return res.json({ ok: true });
  if (await DashboardUser.exists({ _id: req.params.id })) return res.status(409).json({ error: 'Switch the account off first' });
  res.status(404).json({ error: 'user not found' });
});
