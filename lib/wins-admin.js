import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'crypto';

const KEYLEN = 32;
const SCRYPT = { N: 16384, r: 8, p: 1 };
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DUMMY_SALT = Buffer.alloc(16, 7);
const DUMMY_HASH = Buffer.alloc(KEYLEN, 3);

function digestsEqual(left, right) {
  const a = createHash('sha256').update(left).digest();
  const b = createHash('sha256').update(right).digest();
  return timingSafeEqual(a, b);
}

function scryptHash(password, salt) {
  return scryptSync(password, salt, KEYLEN, SCRYPT);
}

function parseStored(stored) {
  if (typeof stored !== 'string') return null;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return null;
  if (!/^[0-9a-f]+$/i.test(parts[1]) || !/^[0-9a-f]+$/i.test(parts[2])) return null;
  const salt = Buffer.from(parts[1], 'hex');
  const hash = Buffer.from(parts[2], 'hex');
  if (salt.length < 8 || hash.length !== KEYLEN) return null;
  return { salt, hash };
}

export function hashWinsPassword(password, salt = randomBytes(16)) {
  const saltBuf = Buffer.isBuffer(salt) ? salt : Buffer.from(salt);
  const hash = scryptHash(String(password), saltBuf);
  return `scrypt$${saltBuf.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyWinsPassword(password, stored) {
  const parsed = parseStored(stored);
  const actual = scryptHash(String(password), parsed ? parsed.salt : DUMMY_SALT);
  const expected = parsed ? parsed.hash : DUMMY_HASH;
  return Boolean(parsed) && digestsEqual(actual, expected);
}

export function winsAdminUsers() {
  const raw = process.env.WINS_ADMIN_USERS;
  if (!raw || typeof raw !== 'string') return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const users = [];
  for (const item of parsed) {
    if (!item || typeof item.email !== 'string' || typeof item.hash !== 'string') continue;
    const email = item.email.trim().toLowerCase();
    if (!email || email.length > 200 || !parseStored(item.hash)) continue;
    users.push({ email, hash: item.hash });
  }
  return users;
}

export function drawingAuthConfigured() {
  return Boolean(process.env.WINS_ADMIN_KEY) || winsAdminUsers().length > 0;
}

function findUser(email) {
  const want = createHash('sha256').update(email).digest();
  let found = null;
  for (const user of winsAdminUsers()) {
    const got = createHash('sha256').update(user.email).digest();
    if (timingSafeEqual(want, got)) found = user;
  }
  return found;
}

export function passwordAuthorized(email, password) {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const secret = typeof password === 'string' ? password : '';
  const usable = normalized.length > 0 && normalized.length <= 200 && secret.length > 0 && secret.length <= 200;
  const user = usable ? findUser(normalized) : null;
  const ok = verifyWinsPassword(usable ? secret : 'x', user ? user.hash : null);
  return Boolean(user) && usable && ok;
}

function keyMatches(provided, usable) {
  const expected = process.env.WINS_ADMIN_KEY || '';
  const attempt = usable ? provided : 'x';
  const ok = digestsEqual(attempt, expected || 'x');
  return Boolean(expected) && usable && ok;
}

// Password-only sign-in. Every stored hash is checked, and the shared key is
// checked too. The loop does not return early, so a match does not reveal
// which entry succeeded.
export function matchAdminPassword(password) {
  const secret = typeof password === 'string' ? password : '';
  const usable = secret.length > 0 && secret.length <= 200;
  const attempt = usable ? secret : 'x';
  const users = winsAdminUsers();
  let matched = null;
  for (const user of users) {
    const ok = verifyWinsPassword(attempt, user.hash);
    if (usable && ok && matched == null) matched = user;
  }
  if (users.length === 0) verifyWinsPassword(attempt, null);
  const key = keyMatches(secret, usable);
  return { user: usable ? matched : null, key };
}

const LOGIN_FAILED = { status: 401, body: { error: 'That login did not work.' } };

export function resolvePasswordLogin(body) {
  const email = typeof body?.email === 'string' ? body.email : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (password && !email) {
    const match = matchAdminPassword(password);
    if (match.user) {
      const token = issueAdminToken(match.user.email);
      if (!token) return LOGIN_FAILED;
      return { status: 200, body: { ok: true, token } };
    }
    if (match.key) return { status: 200, body: { ok: true, token: password } };
    return LOGIN_FAILED;
  }
  if (email || password) {
    if (!passwordAuthorized(email, password)) return LOGIN_FAILED;
    const token = issueAdminToken(email);
    if (!token) return LOGIN_FAILED;
    return { status: 200, body: { ok: true, token } };
  }
  return null;
}

export function issueAdminToken(email) {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const user = findUser(normalized);
  if (!user) return null;
  const exp = Date.now() + TOKEN_TTL_MS;
  const emailPart = Buffer.from(user.email, 'utf8').toString('base64url');
  const body = `${emailPart}.${exp}`;
  const mac = createHmac('sha256', user.hash).update(body).digest('base64url');
  return `wins1.${body}.${mac}`;
}

function tokenAuthorized(token) {
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'wins1') return false;
  const [, emailPart, expStr, mac] = parts;
  let email = '';
  try {
    email = Buffer.from(emailPart, 'base64url').toString('utf8');
  } catch {
    email = '';
  }
  const exp = Number(expStr);
  const user = email ? findUser(email) : null;
  const key = user ? user.hash : 'scrypt$dummy$dummy';
  const expected = createHmac('sha256', key).update(`${emailPart}.${expStr}`).digest('base64url');
  const same = digestsEqual(String(mac), expected);
  return Boolean(user) && same && Number.isFinite(exp) && exp > Date.now();
}

function keyAuthorized(provided) {
  const expected = process.env.WINS_ADMIN_KEY || '';
  if (!expected || provided.length > 200) return false;
  return digestsEqual(provided, expected);
}

export function adminAuthorized(provided) {
  if (typeof provided !== 'string' || !provided || provided.length > 800) return false;
  if (provided.startsWith('wins1.')) return tokenAuthorized(provided);
  return keyAuthorized(provided);
}
