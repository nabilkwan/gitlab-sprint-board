'use strict';
// Public hub: anyone may sign in. Sessions exist only in memory.
const crypto = require('node:crypto');
const { derive, same } = require('./members');

function createVisitors({ max = 200 } = {}) {
  let devices = [];
  return {
    devices: () => devices,
    save() {},
    add(publicKey) {
      if (devices.length >= max) throw Object.assign(new Error('The board is full right now. Try again later.'), { status: 429 });
      const secret = crypto.randomBytes(32).toString('base64url');
      const device = { id: crypto.randomBytes(8).toString('hex'), name: 'visitor', proof: derive(secret, 'proof').toString('hex'), publicKey, status: 'active' };
      devices.push(device);
      return { device, secret };
    },
    authenticate(id, secret) {
      const d = devices.find((x) => x.id === id);
      return d && same(derive(secret, 'proof').toString('hex'), d.proof) ? d : null;
    },
    forget(device) { devices = devices.filter((d) => d !== device); },
  };
}

module.exports = { createVisitors };
