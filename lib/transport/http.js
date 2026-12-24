'use strict';
// Minimal HTTP POST. Not fetch(): the web server inside Tapo devices answers 400 to undici's requests.

const http = require('node:http');
const https = require('node:https');

const agent = new http.Agent({ keepAlive: true, maxSockets: 2, keepAliveMsecs: 10_000 });
// Devices have certificates of their own making, so there is nothing to check them against. That they are
// the right ones is proved by the login inside (TPAP: both sides show that they know the password).
const tlsAgent = new https.Agent({ keepAlive: true, maxSockets: 2, keepAliveMsecs: 10_000, rejectUnauthorized: false });

function httpPost(url, body, { cookie, timeoutMs = 5000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const secure = url.startsWith('https:');
    const req = (secure ? https : http).request(url, {
      method: 'POST',
      agent: secure ? tlsAgent : agent,
      headers: { 'Content-Length': body.length, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    }, (res) => {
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
    req.on('error', (err) => {clearTimeout(timer); reject(err);});
    req.end(body);
  });
}

module.exports = { httpPost };
