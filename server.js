#!/usr/bin/env node
// GitLab Sprint Board for one person on their own machine. For several people on a private network, see hub.js.
// Reads a GitLab token (GITLAB_TOKEN, or from glab) and keeps it in memory only.
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createBoard } = require('./board');
const { fileStore } = require('./store');
const { gitlabUrl, createSend } = require('./http');
const { readPublic } = require('./static');

const configFile = path.join(__dirname, 'config.json');
if (!fs.existsSync(configFile)) {
  console.error('config.json not found. Copy config.example.json to config.json and fill in your GitLab host and username.');
  process.exit(1);
}
const CONFIG = JSON.parse(fs.readFileSync(configFile, 'utf8'));

function readToken() {
  if (process.env.GITLAB_TOKEN) return process.env.GITLAB_TOKEN.trim();
  try {
    return execFileSync('glab', ['config', 'get', 'token', '--host', CONFIG.gitlabHost], { encoding: 'utf8' }).trim();
  } catch {
    console.error(`No GitLab token. Set GITLAB_TOKEN (read_api scope), or sign in with: glab auth login --hostname ${CONFIG.gitlabHost}`);
    process.exit(1);
  }
}

function listenHost() {
  if (process.env.HOST) return process.env.HOST;
  if (CONFIG.listen.host) return CONFIG.listen.host;
  const iface = os.networkInterfaces()[CONFIG.listen.interface] || [];
  const v4 = iface.find((a) => a.family === 'IPv4' && !a.internal);
  if (!v4) { console.error(`No IPv4 address on ${CONFIG.listen.interface}; set listen.host in config.json or HOST=...`); process.exit(1); }
  return v4.address;
}

const board = createBoard({ config: CONFIG, token: readToken(), store: fileStore(path.join(__dirname, 'data', 'state.json')) });
const { send } = createSend(gitlabUrl(CONFIG));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await board.handleApi(req, res, url);
    const file = readPublic(url.pathname);
    return file ? send(res, 200, file.data, file.type) : send(res, 404, 'Not found', 'text/plain');
  } catch (e) {
    console.error(new Date().toISOString(), req.method, url.pathname, e.message);
    return send(res, [400, 404, 413, 503].includes(e.status) ? e.status : 502, { error: e.message });
  }
});

const host = listenHost();
const port = Number(process.env.PORT || CONFIG.listen.port);
server.listen(port, host, () => {
  console.log(`Sprint Board running at http://${host.includes(':') ? `[${host}]` : host}:${port}`);
  board.start();
});
