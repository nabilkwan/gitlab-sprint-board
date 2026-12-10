'use strict';
// HTTP helpers shared by every version of the server.

const gitlabUrl = (config) => config.gitlabUrl || `https://${config.gitlabHost}`;

// img-src allows any https picture: pictures on a page can be links (shared/layout.ts isImageLink). Referrer-Policy
// keeps the board's address from those hosts.
function createSend(web) {
  const headers = {
    'Content-Security-Policy': `default-src 'self'; img-src 'self' data: https: ${web}; media-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  function send(res, status, data, type = 'application/json; charset=utf-8') {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
    res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
  }
  return { send, headers };
}

// A saved page can hold small pictures, so it may be larger than other requests.
const LAYOUT_MAX = 96 * 1024;

async function readBody(req, max = 64 * 1024) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > max) throw Object.assign(new Error('body too large'), { status: 413 }); }
  let body;
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = null; }
  if (!body || typeof body !== 'object') throw Object.assign(new Error('bad JSON'), { status: 400 });
  return body;
}

module.exports = { gitlabUrl, createSend, readBody, LAYOUT_MAX };
