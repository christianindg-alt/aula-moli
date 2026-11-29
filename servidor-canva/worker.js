// ===================================================================
//  Servidor pequeño de Molí para Canva (Cloudflare Worker)
//  - Hace el inicio de sesión oficial de Canva (OAuth con PKCE).
//  - Guarda la clave secreta de Canva: nunca llega al navegador.
//  - Pasa a Canva los pedidos de la página: lista de diseños y exportar páginas como imagen.
//
//  Variables (en Cloudflare → Worker → Settings → Variables):
//    CANVA_CLIENT_ID      (texto)   el "Client ID" de tu integración en canva.dev
//    CANVA_CLIENT_SECRET  (secreto) el "Client secret" de canva.dev  ← lo pegas tú, nunca en GitHub
//    ALLOWED_ORIGINS      (texto)   páginas que pueden usarlo, separadas por coma
//                                   ej.: https://christianindg-alt.github.io,http://localhost:8080
//
//  La sesión de cada persona va cifrada (AES-GCM) dentro de un "pase" que guarda su navegador;
//  el servidor no guarda nada, así que no hace falta base de datos.
// ===================================================================

const CANVA_AUTH = 'https://www.canva.com/api/oauth/authorize';
const CANVA_API = 'https://api.canva.com/rest/v1';
const SCOPES = 'design:meta:read design:content:read';   // sólo ver diseños y exportarlos: nada de borrar ni modificar

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/login') return login(url, env);
      if (url.pathname === '/callback') return await callback(req, url, env);
      if (url.pathname.startsWith('/api/')) return await api(req, url, env);
      return new Response('Servidor de Molí para Canva: funcionando ✅', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    } catch (e) {
      return new Response('Error: ' + (e && e.message || e), { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  }
};

// ---------- utilidades ----------
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const rand = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
const allowed = env => String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);

async function key(env) {
  if (!env.CANVA_CLIENT_SECRET || !env.CANVA_CLIENT_ID) throw new Error('Faltan CANVA_CLIENT_ID o CANVA_CLIENT_SECRET en el Worker');
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(env.CANVA_CLIENT_SECRET + ':moli-sesion-v1'));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(env, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), enc.encode(JSON.stringify(obj)));
  const out = new Uint8Array(12 + ct.byteLength); out.set(iv); out.set(new Uint8Array(ct), 12); return b64u(out);
}
async function open(env, s) {
  try { const b = unb64u(s); const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, await key(env), b.slice(12)); return JSON.parse(dec.decode(pt)); }
  catch { return null; }
}
const basic = env => 'Basic ' + btoa(env.CANVA_CLIENT_ID + ':' + env.CANVA_CLIENT_SECRET);
const redirectUri = url => url.origin + '/callback';

async function tokenRequest(env, body) {
  const r = await fetch(CANVA_API + '/oauth/token', { method: 'POST', headers: { authorization: basic(env), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Canva no dio el acceso (' + r.status + '): ' + (j.error_description || j.message || j.error || ''));
  return { a: j.access_token, r: j.refresh_token, e: Date.now() + (j.expires_in || 3600) * 1000 };
}

// ---------- 1) inicio de sesión: la página abre esto en una ventanita ----------
async function login(url, env) {
  const origin = (url.searchParams.get('origin') || '').replace(/\/$/, '');
  if (!allowed(env).includes(origin)) return new Response('Página no autorizada: ' + origin, { status: 403 });
  const verifier = rand(48), state = rand(24);
  const challenge = b64u(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  const cookie = await seal(env, { v: verifier, s: state, o: origin, t: Date.now() });
  const q = new URLSearchParams({ response_type: 'code', client_id: env.CANVA_CLIENT_ID, redirect_uri: redirectUri(url), scope: SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256' });
  return new Response(null, { status: 302, headers: { location: CANVA_AUTH + '?' + q, 'set-cookie': `moli_oauth=${cookie}; Path=/callback; Max-Age=600; HttpOnly; Secure; SameSite=Lax`, 'cache-control': 'no-store' } });
}

// ---------- 2) Canva vuelve aquí; se entrega el "pase" a la página y se cierra la ventanita ----------
async function callback(req, url, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)moli_oauth=([^;]+)/);
  const c = m && await open(env, m[1]);
  if (!c || Date.now() - c.t > 600000) return finish(null, { error: 'La sesión de inicio caducó. Vuelve a intentarlo.' });
  if (url.searchParams.get('error')) return finish(c.o, { error: 'Canva: ' + (url.searchParams.get('error_description') || url.searchParams.get('error')) });
  if (url.searchParams.get('state') !== c.s) return finish(c.o, { error: 'Respuesta de Canva no válida (state).' });
  try {
    const t = await tokenRequest(env, { grant_type: 'authorization_code', code: url.searchParams.get('code') || '', code_verifier: c.v, redirect_uri: redirectUri(url) });
    return finish(c.o, { session: await seal(env, t) });
  } catch (e) { return finish(c.o, { error: e.message }); }
}
function finish(origin, data) {
  const msg = JSON.stringify({ type: 'moli-canva', ...data }).replace(/</g, '\\u003c');
  const target = JSON.stringify(origin || '').replace(/</g, '\\u003c');
  const html = `<!doctype html><meta charset="utf-8"><title>Molí + Canva</title><body style="font:600 16px system-ui;text-align:center;padding:40px;color:#1e3a8a">
<p>${data.error ? '⚠️ No se pudo conectar.' : '✅ ¡Listo! Ya puedes volver al aula.'}</p><script>
try { if (window.opener && ${target}) window.opener.postMessage(${msg}, ${target}); } catch (e) {}
setTimeout(function () { window.close(); }, ${data.error ? 4000 : 600});
</script>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'moli_oauth=; Path=/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax', 'cache-control': 'no-store' } });
}

// ---------- 3) pedidos de la página ----------
async function api(req, url, env) {
  const origin = (req.headers.get('origin') || '').replace(/\/$/, '');
  const ok = allowed(env).includes(origin);
  const cors = { 'access-control-allow-origin': ok ? origin : 'null', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-expose-headers': 'x-moli-session', vary: 'Origin' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!ok) return json({ error: 'Página no autorizada' }, 403, cors);

  const auth = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  let t = auth && await open(env, auth), renewed = null;
  if (!t) return json({ error: 'Sin sesión' }, 401, cors);
  if (Date.now() > t.e - 60000) {                                     // el acceso dura unas horas: se renueva solo
    try { t = await tokenRequest(env, { grant_type: 'refresh_token', refresh_token: t.r }); renewed = await seal(env, t); }
    catch { return json({ error: 'La sesión de Canva caducó' }, 401, cors); }
  }
  if (renewed) cors['x-moli-session'] = renewed;
  const canva = (path, init = {}) => fetch(CANVA_API + path, { ...init, headers: { authorization: 'Bearer ' + t.a, 'content-type': 'application/json', ...(init.headers || {}) } });
  const pass = async r => { const j = await r.json().catch(() => ({})); return json(r.ok ? j : { error: j.message || j.code || ('Canva respondió ' + r.status) }, r.ok ? 200 : (r.status === 401 ? 401 : 502), cors); };
  const p = url.pathname;

  if (p === '/api/designs' && req.method === 'GET') {                 // lista de diseños (los más recientes primero)
    const q = new URLSearchParams({ ownership: 'any', sort_by: 'modified_descending' });
    const cont = url.searchParams.get('continuation'), search = url.searchParams.get('query');
    if (cont) q.set('continuation', cont); if (search) q.set('query', search.slice(0, 255));
    const r = await canva('/designs?' + q);
    if (!r.ok) return pass(r);
    const j = await r.json();
    return json({ continuation: j.continuation || null, items: (j.items || []).map(d => ({ id: d.id, title: d.title || 'Sin título', thumb: d.thumbnail && d.thumbnail.url, pages: d.page_count || null, edit: d.urls && d.urls.edit_url })) }, 200, cors);
  }
  let d = p.match(/^\/api\/design\/([\w-]{4,64})$/);
  if (d && req.method === 'GET') {                                     // enlace fresco para abrir el diseño en el Canva original
    const r = await canva('/designs/' + d[1]);
    if (!r.ok) return pass(r);
    const x = (await r.json()).design || {};
    return json({ id: x.id, title: x.title, edit: x.urls && x.urls.edit_url, view: x.urls && x.urls.view_url, pages: x.page_count || null }, 200, cors);
  }
  if (p === '/api/export' && req.method === 'POST') {                  // empezar a exportar un diseño como imágenes
    const b = await req.json().catch(() => ({}));
    if (!/^[\w-]{4,64}$/.test(b.design_id || '')) return json({ error: 'Diseño no válido' }, 400, cors);
    const r = await canva('/exports', { method: 'POST', body: JSON.stringify({ design_id: b.design_id, format: { type: 'jpg', quality: 85 } }) });
    if (!r.ok) return pass(r);
    const j = await r.json();
    return json({ id: j.job.id, status: j.job.status }, 200, cors);
  }
  let m = p.match(/^\/api\/export\/([\w-]{4,128})$/);
  if (m && req.method === 'GET') {                                     // ¿ya terminó?
    const r = await canva('/exports/' + m[1]);
    if (!r.ok) return pass(r);
    const j = (await r.json()).job || {};
    return json({ status: j.status, pages: (j.urls || []).length, error: j.error && j.error.message }, 200, cors);
  }
  m = p.match(/^\/api\/export\/([\w-]{4,128})\/page\/(\d{1,3})$/);
  if (m && req.method === 'GET') {                                     // una página como imagen (la URL sale de Canva, no del navegador)
    const r = await canva('/exports/' + m[1]);
    if (!r.ok) return pass(r);
    const urls = ((await r.json()).job || {}).urls || [], u = urls[+m[2]];
    if (!u) return json({ error: 'No existe esa página' }, 404, cors);
    const img = await fetch(u);
    if (!img.ok) return json({ error: 'No se pudo bajar la página' }, 502, cors);
    return new Response(img.body, { headers: { ...cors, 'content-type': img.headers.get('content-type') || 'image/jpeg', 'cache-control': 'no-store' } });
  }
  if (p === '/api/logout' && req.method === 'POST') {                  // salir: se anula el acceso en Canva
    await fetch(CANVA_API + '/oauth/revoke', { method: 'POST', headers: { authorization: basic(env), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: t.r || t.a }) }).catch(() => {});
    return json({ ok: true }, 200, cors);
  }
  return json({ error: 'No encontrado' }, 404, cors);
}
const json = (o, status, headers) => new Response(JSON.stringify(o), { status, headers: { ...headers, 'content-type': 'application/json; charset=utf-8' } });
