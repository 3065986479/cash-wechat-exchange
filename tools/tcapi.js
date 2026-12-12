// 腾讯云 API 3.0 签名调用小工具：node tools/tcapi.js <service> <version> <action> '<json>' [region]
const crypto = require('crypto');

const SECRET_ID = process.env.TC_SECRET_ID;
const SECRET_KEY = process.env.TC_SECRET_KEY;

function sha256hex(s) { return crypto.createHash('sha256').update(s, 'utf8').digest('hex'); }
function hmac(key, s) { return crypto.createHmac('sha256', key).update(s, 'utf8').digest(); }

async function main() {
  const [service, version, action, raw, region] = process.argv.slice(2);
  const payload = raw && raw.trim() ? raw : '{}';
  const host = service + '.tencentcloudapi.com';
  const ts = Math.floor(Date.now() / 1000);
  const date = new Date(ts * 1000).toISOString().slice(0, 10);
  const contentType = 'application/json; charset=utf-8';

  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\n`;
  const signedHeaders = 'content-type;host';
  const canonicalRequest = ['POST', '/', '', canonicalHeaders, signedHeaders, sha256hex(payload)].join('\n');
  const scope = `${date}/${service}/tc3_request`;
  const stringToSign = ['TC3-HMAC-SHA256', String(ts), scope, sha256hex(canonicalRequest)].join('\n');
  const kDate = hmac('TC3' + SECRET_KEY, date);
  const kService = hmac(kDate, service);
  const kSigning = hmac(kService, 'tc3_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  const authorization = `TC3-HMAC-SHA256 Credential=${SECRET_ID}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const headers = {
    Authorization: authorization,
    'Content-Type': contentType,
    Host: host,
    'X-TC-Action': action,
    'X-TC-Version': version,
    'X-TC-Timestamp': String(ts)
  };
  if (region) headers['X-TC-Region'] = region;

  const res = await fetch(`https://${host}`, { method: 'POST', headers, body: payload });
  const text = await res.text();
  console.log(text);
}

main().catch(e => { console.error('ERR', e.message); process.exit(1); });
