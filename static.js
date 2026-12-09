'use strict';
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

// A file under public/, or null.
function readPublic(pathname) {
  const full = path.join(PUBLIC, path.normalize(pathname === '/' ? 'index.html' : pathname.slice(1)));
  if (!full.startsWith(PUBLIC + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return { data: fs.readFileSync(full), type: MIME[path.extname(full)] || 'application/octet-stream' };
}

module.exports = { readPublic };
