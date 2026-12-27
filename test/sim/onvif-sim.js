'use strict';
// A pretend Tapo camera for tests: ONVIF device service with WS-Security digest checking, and an
// events pull point on a second port (like the C200's :1024) that reports motion when told to.
const http = require('node:http');
const crypto = require('node:crypto');

const ok = (body) => `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body>${body}</s:Body></s:Envelope>`;
const fault = (code, text) => ok(`<s:Fault><s:Code><s:Value>s:Sender</s:Value><s:Subcode><s:Value>${code}</s:Value></s:Subcode></s:Code><s:Reason><s:Text>${text}</s:Text></s:Reason></s:Fault>`);
const pick = (xml, name) => {
  const m = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([^<]*)<`).exec(xml);
  return m ? m[1] : null;
};

class OnvifSim {
  constructor({ username = 'cam', password = 'secret', mac = 'A8:6E:84:00:00:01', model = 'Tapo C200', host = '127.0.0.1' } = {}) {
    Object.assign(this, { username, password, mac, model, host });
    this.subscriptions = 0;
    this.live = new Set();
    this.queue = [];
    this.waiting = [];
    this.deaf = new Set(); // subscriptions that still answer 200 but never get an event (C200 after an Unsubscribe elsewhere)
    this.unsubscribes = 0;
    // how a poll with nothing to report ends: 'empty' answer (C200), 'hangup' = connection closed after
    // the wait (C110), 'partial' = closed in the middle of the answer, 'instant' = closed at once
    this.quiet = 'empty';
    this.hangups = 0;
  }

  authOk(xml) {
    const user = pick(xml, 'Username'), pass = pick(xml, 'Password'), nonce = pick(xml, 'Nonce'), created = pick(xml, 'Created');
    if (user !== this.username || !pass || !nonce || !created) {return false;}
    const want = crypto.createHash('sha1').update(Buffer.concat([Buffer.from(nonce, 'base64'), Buffer.from(created), Buffer.from(this.password)])).digest('base64');
    return want === pass;
  }

  handle(req, res, xml, events) {
    const send = (status, body) => {res.writeHead(status, { 'Content-Type': 'application/soap+xml' }); res.end(body);};
    if (/GetSystemDateAndTime/.test(xml)) {
      const d = new Date();
      return send(200, ok(`<tds:GetSystemDateAndTimeResponse><tt:UTCDateTime><tt:Time><tt:Hour>${d.getUTCHours()}</tt:Hour><tt:Minute>${d.getUTCMinutes()}</tt:Minute><tt:Second>${d.getUTCSeconds()}</tt:Second></tt:Time><tt:Date><tt:Year>${d.getUTCFullYear()}</tt:Year><tt:Month>${d.getUTCMonth() + 1}</tt:Month><tt:Day>${d.getUTCDate()}</tt:Day></tt:Date></tt:UTCDateTime></tds:GetSystemDateAndTimeResponse>`));
    }
    if (!this.authOk(xml)) {return send(400, fault('ter:NotAuthorized', 'Sender not Authorized'));}
    if (!events) {
      if (/GetDeviceInformation/.test(xml)) {return send(200, ok(`<tds:GetDeviceInformationResponse><tds:Manufacturer>tp-link</tds:Manufacturer><tds:Model>${this.model}</tds:Model><tds:FirmwareVersion>1.5.7 Build 1</tds:FirmwareVersion><tds:SerialNumber>sim</tds:SerialNumber><tds:HardwareId>5.0</tds:HardwareId></tds:GetDeviceInformationResponse>`));}
      if (/GetNetworkInterfaces/.test(xml)) {return send(200, ok(`<tds:GetNetworkInterfacesResponse><tds:NetworkInterfaces token="eth0"><tt:Info><tt:HwAddress>${this.mac.toLowerCase()}</tt:HwAddress></tt:Info></tds:NetworkInterfaces></tds:GetNetworkInterfacesResponse>`));}
      if (/GetCapabilities/.test(xml)) {return send(200, ok(`<tds:GetCapabilitiesResponse><tds:Capabilities><tt:Events><tt:XAddr>http://${this.host}:${this.port}/onvif/service</tt:XAddr></tt:Events></tds:Capabilities></tds:GetCapabilitiesResponse>`));}
      if (/CreatePullPointSubscription/.test(xml)) {
        const id = `/event-${++this.subscriptions}`;
        this.live.add(id);
        return send(200, ok(`<tev:CreatePullPointSubscriptionResponse><tev:SubscriptionReference><wsa5:Address>http://${this.host}:${this.eventPort}${id}</wsa5:Address></tev:SubscriptionReference></tev:CreatePullPointSubscriptionResponse>`));
      }
      return send(400, fault('ter:ActionNotSupported', 'not supported'));
    }
    if (!this.live.has(req.url)) {return send(400, fault('ter:InvalidArgVal', 'no such subscription'));}
    if (/Renew|Unsubscribe/.test(xml)) {
      if (/Unsubscribe/.test(xml)) {
        this.live.delete(req.url);
        this.unsubscribes++;
      }
      return send(200, ok('<wsnt:RenewResponse/>'));
    }
    if (/PullMessages/.test(xml)) {
      const seconds = Number((/PT(\d+)S/.exec(xml) || [])[1] || 10);
      const deaf = this.deaf.has(req.url);
      const answer = () => {
        clearTimeout(timer);
        this.waiting = this.waiting.filter((w) => w !== answer);
        const notes = (deaf ? [] : this.queue.splice(0)).map((m) => (m.topic ? `<wsnt:NotificationMessage><wsnt:Topic>${m.topic}</wsnt:Topic><wsnt:Message><tt:Message><tt:Data><tt:SimpleItem Name="${m.name}" Value="${m.value}"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>` : `<wsnt:NotificationMessage><wsnt:Topic>tns1:RuleEngine/CellMotionDetector/Motion</wsnt:Topic><wsnt:Message><tt:Message UtcTime="${new Date().toISOString()}" PropertyOperation="Changed"><tt:Data><tt:SimpleItem Name="IsMotion" Value="${m}"/></tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>`)).join('');
        send(200, ok(`<tev:PullMessagesResponse>${notes}</tev:PullMessagesResponse>`));
      };
      const quiet = () => {
        if (this.quiet === 'empty') {return answer();}
        this.waiting = this.waiting.filter((w) => w !== answer);
        this.hangups++;
        if (this.quiet !== 'partial') {return req.socket.destroy();}
        res.writeHead(200, { 'Content-Type': 'application/soap+xml', 'Content-Length': 5000 });
        res.write('<?xml version="1.0"?>', () => req.socket.destroy());
      };
      const timer = setTimeout(quiet, this.quiet === 'instant' ? 0 : seconds * 1000);
      if (this.queue.length && !deaf) {return answer();}
      if (!deaf) {this.waiting.push(answer);}
      return;
    }
    send(400, fault('ter:ActionNotSupported', 'not supported'));
  }

  server(events) {
    return http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => this.handle(req, res, body, events));
    });
  }

  async start() {
    const listen = (srv) => new Promise((r) => srv.listen(0, this.host, () => r(srv.address().port)));
    this.dev = this.server(false);
    this.ev = this.server(true);
    this.port = await listen(this.dev);
    this.eventPort = await listen(this.ev);
    return this;
  }

  motion(on) {
    this.queue.push(on ? 'true' : 'false');
    for (const w of [...this.waiting]) {w();}
  }

  /** An event of newer cameras, such as IsPet. */
  smart(name, value) {
    this.queue.push({ topic: 'tns1:RuleEngine/TPSmartEventDetector/TPSmartEvent', name, value });
    for (const w of [...this.waiting]) {w();}
  }

  /** Every subscription open now goes silent: Renew and PullMessages still answer 200, never an event. */
  silenceSubscriptions() {
    for (const id of this.live) {this.deaf.add(id);}
    for (const w of [...this.waiting]) {w();}
  }

  dropSubscriptions() {
    this.live.clear();
    for (const w of [...this.waiting]) {w();}
  }

  async waitFor(fn, ms = 5000) {
    const end = Date.now() + ms;
    while (!fn()) {
      if (Date.now() > end) {throw new Error('timed out waiting');}
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  stop() {
    for (const w of [...this.waiting]) {w();}
    for (const s of [this.dev, this.ev]) {s.closeAllConnections?.();}
    return Promise.all([this.dev, this.ev].map((s) => new Promise((r) => s.close(() => r()))));
  }
}

module.exports = { OnvifSim };
