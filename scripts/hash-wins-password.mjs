import { hashWinsPassword } from '../lib/wins-admin.js';
import { exit, stderr, stdin, stdout } from 'process';

const chunks = [];
for await (const chunk of stdin) chunks.push(chunk);
const password = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
if (!password) {
  stderr.write('Enter a password on stdin.\n');
  exit(1);
}
stdout.write(`${hashWinsPassword(password)}\n`);
