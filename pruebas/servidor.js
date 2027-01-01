// Imita a Code.gs y a la subida reanudable de Drive, con fallas a propósito.
// Uso: node servidor.js <puerto> <probabilidad de falla 0..1> <latencia ms>
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const [PUERTO, FALLA, LAT] = [Number(process.argv[2] || 8123), Number(process.argv[3] || 0), Number(process.argv[4] || 50)];
const pedidos = {}, sesiones = {};
let fallas = { api: 0, corte: 0, error500: 0, silencio: 0 };
const nuevo = (t, l) => pedidos[t] = { t, v: '2000009876541234', f: '4x6 Mate', l, s: 'abierto', archivos: [], c: 0 };
const azar = p => Math.random() < p;
const json = (res, o, c = 200) => { res.writeHead(c, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };

const acciones = {
  info: p => p.s === 'cerrado' ? { ok: true, estado: p.s, limite: p.l, venta: '1234', total: p.c }
    : { ok: true, estado: p.s, limite: p.l, formato: p.f, venta: '1234', nombre: 'Laura', subidas: p.archivos.map(a => ({ fp: a.fp, n: a.n })) },
  sesiones: (p, q) => {
    if (p.s === 'cerrado') return { ok: false, error: 'cerrado' };
    let libres = p.l - new Set(p.archivos.map(a => a.fp)).size;
    return { ok: true, sesiones: q.fotos.slice(0, 10).map(f => {
      if (p.archivos.some(a => a.fp === f.fp)) return { ya: true };
      if (!(f.n >= 1 && f.n <= p.l)) return { error: 'foto' };
      if (libres-- <= 0) return { error: 'lleno' };
      if (azar(FALLA / 2)) return { error: 'temporal' };
      const id = crypto.randomUUID();
      sesiones[id] = { p, f, tengo: 0, hash: crypto.createHash('md5'), fin: false };
      return { uri: `http://localhost:${PUERTO}/drive/${id}` };
    }) };
  },
  quitar: (p, q) => { p.archivos = p.archivos.filter(a => a.fp !== q.fp); return { ok: true }; },
  fin: (p, q) => {
    if (p.s === 'cerrado') return { ok: true, total: p.c };
    if (!p.archivos.length) return { ok: false, error: 'vacio' };
    p.c = new Set(p.archivos.map(a => a.fp)).size; p.s = 'cerrado'; p.o = q.notas; return { ok: true, total: p.c };
  }
};

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'PUT,POST', 'Access-Control-Allow-Headers': 'content-range,content-type' }); return res.end(); }
  if (/^\/laura-/.test(u.pathname)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, '../publico/index.html'), 'utf8').replace(/var API = '[^']*'/, `var API = 'http://localhost:${PUERTO}/api'`));
  }
  if (u.pathname === '/nuevo') { nuevo(u.searchParams.get('t'), Number(u.searchParams.get('l'))); return json(res, { ok: 1 }); }
  if (u.pathname === '/ver') { const p = pedidos[u.searchParams.get('t')]; return json(res, { ...p, fallas }); }
  if (u.pathname === '/api') {
    let b = ''; req.on('data', d => b += d); req.on('end', () => setTimeout(() => {
      if (azar(FALLA / 2)) { fallas.api++; return azar(.5) ? req.socket.destroy() : json(res, { ok: false, error: 'temporal' }); }
      const q = JSON.parse(b), p = pedidos[q.t];
      json(res, p ? acciones[q.a](p, q) : { ok: false, error: 'no_existe' });
    }, LAT * (1 + Math.random())));
    return;
  }
  if (u.pathname.startsWith('/drive/')) {
    const s = sesiones[u.pathname.slice(7)], cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Range' };
    if (!s) { res.writeHead(404, cors); return res.end(); }
    const r308 = () => { const h = { ...cors, 'Content-Length': 0 }; if (s.tengo) h.Range = 'bytes=0-' + (s.tengo - 1); res.writeHead(308, h); res.end(); };
    const rango = req.headers['content-range'] || '';
    if (s.fin) { req.resume(); res.writeHead(200, cors); return res.end('{}'); }
    if (/\*\//.test(rango)) { req.resume(); return r308(); }
    const desde = Number((/bytes (\d+)-/.exec(rango) || [0, 0])[1]);
    if (rango && desde !== s.tengo) { req.resume(); res.writeHead(400, cors); return res.end(); }
    if (desde !== s.tengo) { s.tengo = 0; s.hash = crypto.createHash('md5'); }
    const freno = Number(process.argv[5] || 0);
    const corte = azar(FALLA) ? s.f.bytes * Math.random() : Infinity;
    req.on('data', d => {
      if (req.cortado) return;
      s.hash.update(d); s.tengo += d.length;
      if (s.tengo > corte) { req.cortado = true; fallas.corte++; req.socket.destroy(); }
    });
    req.on('end', async () => {
      if (req.cortado) return;
      if (freno) await new Promise(r => setTimeout(r, freno));
      if (azar(FALLA / 3)) { fallas.error500++; res.writeHead(503, cors); return res.end(); }
      if (s.tengo !== s.f.bytes) return r308();
      s.fin = true;
      s.p.archivos.push({ fp: s.f.fp, n: s.f.n, nombre: s.f.nombre, md5: s.hash.digest('hex'), bytes: s.tengo });
      if (azar(FALLA / 3)) { fallas.silencio++; return req.socket.destroy(); } // llegó completa pero el celular no se entera
      res.writeHead(200, cors); res.end('{"id":"x"}');
    });
    return;
  }
  res.writeHead(404); res.end();
}).listen(PUERTO, () => console.log('listo ' + PUERTO));
