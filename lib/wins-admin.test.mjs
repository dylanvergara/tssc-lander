import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adminAuthorized,
  hashWinsPassword,
  issueAdminToken,
  matchAdminPassword,
  passwordAuthorized,
  resolvePasswordLogin,
} from './wins-admin.js';

const hashA = hashWinsPassword('alpha-pass', Buffer.alloc(16, 1));
const hashB = hashWinsPassword('beta-pass', Buffer.alloc(16, 2));
const users = [
  { email: 'a@example.com', hash: hashA },
  { email: 'b@example.com', hash: hashB },
];

function withEnv(envUsers, key, fn) {
  const prevUsers = process.env.WINS_ADMIN_USERS;
  const prevKey = process.env.WINS_ADMIN_KEY;
  const prevNode = process.env.NODE_ENV;
  process.env.WINS_ADMIN_USERS = JSON.stringify(envUsers);
  if (key == null) delete process.env.WINS_ADMIN_KEY;
  else process.env.WINS_ADMIN_KEY = key;
  process.env.NODE_ENV = 'test';
  try {
    return fn();
  } finally {
    if (prevUsers == null) delete process.env.WINS_ADMIN_USERS;
    else process.env.WINS_ADMIN_USERS = prevUsers;
    if (prevKey == null) delete process.env.WINS_ADMIN_KEY;
    else process.env.WINS_ADMIN_KEY = prevKey;
    if (prevNode == null) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNode;
  }
}

test('password alone matches each stored user and ignores the others', () => {
  withEnv(users, 'shared-key', () => {
    const first = matchAdminPassword('alpha-pass');
    const second = matchAdminPassword('beta-pass');
    const neither = matchAdminPassword('nope');
    assert.equal(first.user.email, 'a@example.com');
    assert.equal(first.key, false);
    assert.equal(second.user.email, 'b@example.com');
    assert.equal(second.key, false);
    assert.equal(neither.user, null);
    assert.equal(neither.key, false);
    assert.equal(adminAuthorized(issueAdminToken(first.user.email)), true);
    assert.equal(adminAuthorized(issueAdminToken(second.user.email)), true);
  });
});

test('password alone accepts the shared key without a user match', () => {
  withEnv(users, 'shared-key', () => {
    const match = matchAdminPassword('shared-key');
    assert.equal(match.user, null);
    assert.equal(match.key, true);
    assert.equal(adminAuthorized('shared-key'), true);
  });
});

test('email and password still require that pair', () => {
  withEnv(users, 'shared-key', () => {
    assert.equal(passwordAuthorized('a@example.com', 'alpha-pass'), true);
    assert.equal(passwordAuthorized('b@example.com', 'alpha-pass'), false);
    assert.equal(passwordAuthorized('A@Example.com', 'alpha-pass'), true);
    assert.equal(passwordAuthorized('', 'alpha-pass'), false);
  });
});

test('password login accepts a password alone and still accepts email plus password', () => {
  withEnv(users, 'shared-key', () => {
    const passwordOnly = resolvePasswordLogin({ password: 'beta-pass' });
    assert.equal(passwordOnly.status, 200);
    assert.equal(adminAuthorized(passwordOnly.body.token), true);

    const paired = resolvePasswordLogin({ email: 'a@example.com', password: 'alpha-pass' });
    assert.equal(paired.status, 200);
    assert.equal(adminAuthorized(paired.body.token), true);

    const wrongPair = resolvePasswordLogin({ email: 'b@example.com', password: 'alpha-pass' });
    assert.equal(wrongPair.status, 401);
    assert.equal(wrongPair.body.error, 'That login did not work.');

    const wrong = resolvePasswordLogin({ password: 'nope' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error, 'That login did not work.');

    const shared = resolvePasswordLogin({ password: 'shared-key' });
    assert.equal(shared.status, 200);
    assert.equal(shared.body.token, 'shared-key');
    assert.equal(resolvePasswordLogin({ key: 'shared-key' }), null);
  });
});
