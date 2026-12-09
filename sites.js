'use strict';
// Which GitLab servers people may sign in to.
const net = require('node:net');
const dns = require('node:dns/promises');
const { gitlabUrl } = require('./http');

const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

const privateV4 = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) privateV4.addSubnet(ip, bits, 'ipv4');
const publicV6 = new net.BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
// Documentation, Teredo and 6to4 ranges can hide an IPv4 address.
const oddV6 = new net.BlockList();
for (const [ip, bits] of [['2001:db8::', 32], ['2001::', 32], ['2002::', 16]]) oddV6.addSubnet(ip, bits, 'ipv6');
function isPublic(ip) {
  if (net.isIPv4(ip)) return !privateV4.check(ip, 'ipv4');
  return net.isIPv6(ip) && publicV6.check(ip, 'ipv6') && !oddV6.check(ip, 'ipv6');
}

function createSites({ config, lookup = (name) => dns.lookup(name, { all: true }) }) {
  const listed = config.gitlabs ? config.gitlabs.map((g) => (g.includes('://') ? g : `https://${g}`)) : [gitlabUrl(config)];
  const blocked = (host) => (config.blockedGitlabs || []).some((b) => host === b || host.endsWith(`.${b}`));

  // A DNS answer could change after this check, but then the HTTPS certificate wouldn't match the name.
  async function checkPublic(host) {
    if (!HOST_RE.test(host)) fail('Type a GitLab address like gitlab.example.com');
    if (blocked(host)) fail('That GitLab is not allowed here');
    let found = [];
    try { found = await lookup(host); } catch { /* handled below */ }
    if (!found.length || !found.every((a) => isPublic(a.address))) fail("That address isn't on the public internet");
  }

  return {
    listed,
    allowed: (url) => listed.includes(url) || (!!config.customGitlab && !blocked(new URL(url).hostname)),
    async pick(input) {
      if (input === undefined) return listed[0];
      const typed = String(input).trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
      const known = listed.find((url) => url === input || url === `https://${typed}`);
      if (known) return known;
      if (!config.customGitlab) fail('That GitLab is not allowed here');
      await checkPublic(typed);
      return `https://${typed}`;
    },
    // On a public hub, where GitLab redirects to (e.g. file storage) must be on the public internet too.
    async checkRedirect(url) {
      if (config.mode !== 'public') return;
      if (url.protocol !== 'https:' || url.port) fail("That address isn't allowed");
      await checkPublic(url.hostname);
    },
  };
}

module.exports = { createSites };
