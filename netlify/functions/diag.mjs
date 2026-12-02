// Temporary check for the studio sign-in: says whether the stored login record can be read.
// It never returns any stored value, only whether it exists, its size and which fields it has.
import { getStore } from '@netlify/blobs';

const clean = (err) =>
  `${err && err.name}: ${String(err && err.message)}`
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/[A-Za-z0-9_-]{25,}/g, '[id]')
    .slice(0, 300);

export default async () => {
  const out = { masterSet: Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length >= 8) };
  const strong = getStore({ name: 'bare-beauty', consistency: 'strong' });
  const plain = getStore({ name: 'bare-beauty' });
  for (const [label, s] of [['strong', strong], ['eventual', plain]]) {
    try {
      const text = await s.get('auth');
      if (text === null) out[label] = { exists: false };
      else {
        let keys = null;
        let parses = false;
        try {
          keys = Object.keys(JSON.parse(text)).sort();
          parses = true;
        } catch {}
        out[label] = { exists: true, length: text.length, startsWithBrace: text.trim().startsWith('{'), parses, keys };
      }
    } catch (err) {
      out[label] = { error: clean(err), status: err && err.status };
    }
  }
  try {
    const meta = await strong.getMetadata('auth');
    out.metadata = meta ? { exists: true, hasEtag: Boolean(meta.etag) } : { exists: false };
  } catch (err) {
    out.metadata = { error: clean(err), status: err && err.status };
  }
  try {
    const { blobs } = await strong.list({ prefix: 'throttle/' });
    out.throttleRecords = blobs.length;
  } catch (err) {
    out.throttleRecords = { error: clean(err) };
  }
  return new Response(JSON.stringify(out, null, 2), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
};

export const config = { path: '/diag-7f3k' };
