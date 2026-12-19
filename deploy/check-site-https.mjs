#!/usr/bin/env node
// Live check of customer domains served by the forwarding server.
//
//   node deploy/check-site-https.mjs --ip 203.0.113.10 [--site] example.com www.example.com
//
// For each host it checks that:
//   1. DNS points only at the forwarding server's address (--ip)
//   2. HTTPS answers with a certificate the system trusts, for that host, with at least 14 days left
//   3. with --site (a published website): plain http:// redirects to https:// and HTTPS sends HSTS
// Exit code 1 when anything fails, so it can run from a scheduler or a deploy step.
import dns from 'node:dns/promises';
import http from 'node:http';
import tls from 'node:tls';

const args = process.argv.slice(2);
const ipAt = args.indexOf('--ip');
const expectIp = ipAt >= 0 ? args[ipAt + 1] : undefined;
const expectSite = args.includes('--site');
const hosts = args.filter((a, i) => !a.startsWith('--') && i !== ipAt + 1);
if (!expectIp || hosts.length === 0) {
  console.error('Usage: node deploy/check-site-https.mjs --ip <forwarding ip> [--site] <host> [host...]');
  process.exit(2);
}

const MIN_DAYS = 14;
const results = [];
const note = (host, name, ok, detail = '') => {
  results.push({ host, name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${host.padEnd(32)} ${name}${detail ? `  (${detail})` : ''}`);
};

function certificate(host) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port: 443, servername: host, timeout: 10_000 }, () => {
      resolve({ authorized: socket.authorized, error: socket.authorizationError, cert: socket.getPeerCertificate() });
      socket.end();
    });
    socket.on('error', (e) => resolve({ authorized: false, error: e.message, cert: null }));
    socket.on('timeout', () => { resolve({ authorized: false, error: 'timeout', cert: null }); socket.destroy(); });
  });
}

function request(host, scheme) {
  return new Promise((resolve) => {
    const lib = scheme === 'https' ? import('node:https') : Promise.resolve(http);
    lib.then((m) => {
      const req = m.request({ host, path: '/', method: 'GET', timeout: 10_000, servername: host, headers: { host } }, (res) => {
        res.resume();
        resolve({ status: res.statusCode, headers: res.headers });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
      req.end();
    });
  });
}

for (const host of hosts) {
  let addrs = [];
  try {
    addrs = await dns.resolve4(host);
  } catch {
    // The direct lookup can be blocked on some networks; fall back to the system resolver.
    try { addrs = (await dns.lookup(host, { all: true, family: 4 })).map((a) => a.address); } catch { /* not found */ }
  }
  note(host, 'DNS points only at our server', addrs.length > 0 && addrs.every((a) => a === expectIp), addrs.join(', ') || 'no A record');

  const { authorized, error, cert } = await certificate(host);
  note(host, 'HTTPS certificate is trusted', authorized, authorized ? '' : String(error));
  if (cert?.valid_to) {
    const days = Math.floor((new Date(cert.valid_to).getTime() - Date.now()) / 86_400_000);
    note(host, `certificate has at least ${MIN_DAYS} days left`, days >= MIN_DAYS, `${days} days`);
  }

  if (expectSite) {
    const plain = await request(host, 'http');
    const target = plain?.headers?.location ?? '';
    note(host, 'http:// redirects to https://', Boolean(plain) && [301, 302, 307, 308].includes(plain.status) && target.startsWith(`https://${host}`), `${plain?.status ?? 'no answer'} ${target}`);
    const secure = await request(host, 'https');
    note(host, 'https:// answers with HSTS', secure?.status === 200 && Boolean(secure.headers['strict-transport-security']), `${secure?.status ?? 'no answer'}`);
  }
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
