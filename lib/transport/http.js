'use strict';
// Minimal HTTP POST. Not fetch(): the web server inside Tapo devices answers 400 to undici's requests.

const http = require('node:http');
const https = require('node:https');

const agent = new http.Agent({ keepAlive: true, maxSockets: 2, keepAliveMsecs: 10_000 });
// Devices have certificates of their own making, so there is nothing to check them against. That they are
// the right ones is proved by the login inside (TPAP: both sides show that they know the password).
const tlsAgent = new https.Agent({ keepAlive: true, maxSockets: 2, keepAliveMsecs: 10_000, rejectUnauthorized: false });

function post(url, body, { cookie, timeoutMs = 5000, headers = {}, once = false } = {}) {
  return new Promise((resolve, reject) => {
    let answered = false;
    const secure = url.startsWith('https:');
    const req = (secure ? https : http).request(url, {
      method: 'POST',
      ...(once ? { agent: false, ...(secure ? { rejectUnauthorized: false } : {}) } : { agent: secure ? tlsAgent : agent }),
      headers: { 'Content-Length': body.length, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    }, (res) => {
      answered = true;
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        clearTimeout(timer);
        resolve({
          status: res.statusCode,
          body: Buffer.concat(chunks),
          setCookie: [].concat(res.headers['set-cookie'] || [])[0],
        });
      });
      res.on('error', (err) => {clearTimeout(timer); reject(err);});
    });
    const timer = setTimeout(() => {
      const err = new Error(`no answer within ${timeoutMs} ms`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    }, timeoutMs);
    req.on('error', (err) => {
      clearTimeout(timer);
      err.stale = req.reusedSocket && !answered && (err.code === 'ECONNRESET' || err.code === 'EPIPE');
      reject(err);
    });
    req.end(body);
  });
}

/**
 * A kept connection can be closed by the device at the very moment it is used again: that says nothing, so once more.
 * `once`: for commands that may not be done twice (a garage door's button). Those get a new connection, so there is nothing to repeat.
 */
function httpPost(url, body, opts) {
  return post(url, body, opts).catch((err) => {
    if (!err.stale) {throw err;}
    return post(url, body, opts);
  });
}

module.exports = { httpPost };
