// Medição Enaex: guarda o app e TODAS as bibliotecas no cache para abrir sem sinal no campo.
// Aumente a versão sempre que publicar um index.html novo.
const CACHE = 'croqui-real-v34';
const CORE = [
  './', './index.html', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png',
  './lib/pdf.min.js', './lib/pdf.worker.min.js', './lib/jspdf.umd.min.js', './lib/xlsx.full.min.js', './campo.html', './campo2.html', './campo3.html', './temporizacao.html', './tz-manifest.webmanifest', './tz-icon-192.png', './tz-icon-512.png', './tz-icon-maskable-512.png', './tz-apple-touch-icon.png',
  // Carregamento de Campo também fica guardado já na instalação (senão, sem sinal, abria a Medição)
  './carregamento-campo.html', './carregamento.webmanifest', './carregamento-icon-192.png', './carregamento-icon-512.png', './carregamento-icon-maskable-512.png', './carregamento-apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(async keys => {
      // Antes de apagar o cache velho, leva para o novo o Carregamento que estiver só lá
      const novo = await caches.open(CACHE);
      for (const k of keys.filter(k => k !== CACHE)) {
        try {
          const velho = await caches.open(k);
          for (const r of await velho.keys()) if (/\/carregamento[^/]*\.html$/.test(new URL(r.url).pathname) && !(await novo.match(r))) await novo.put(r, await velho.match(r));
        } catch (_) {}
      }
      return keys;
    })
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Responde do cache na hora e atualiza o cache pela rede em segundo plano.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith('http')) return;
  // Carregamento de Campo: rede primeiro (abre sempre a versão publicada), cache só sem sinal
  const u = new URL(req.url);
  if (req.mode === 'navigate' && u.origin === self.location.origin && /\/carregamento[^/]*\.html$/.test(u.pathname)) {
    e.respondWith(caches.open(CACHE).then(async cache => {
      const key = u.origin + u.pathname;
      const rede = fetch(key, { cache: 'no-cache' }).then(res => { if (res && res.ok) { cache.put(key, res.clone()); return res; } throw new Error('http'); });
      try {
        return await Promise.race([rede, new Promise((_, no) => setTimeout(() => no(new Error('tempo')), 6000))]);
      } catch (err) {
        // Sinal fraco: usa a cópia guardada do PRÓPRIO Carregamento (em qualquer cache). Nunca abre a Medição no lugar.
        const guardado = (await cache.match(key)) || (await caches.match(key)) || (await caches.match(req, { ignoreSearch: true }));
        if (guardado) return guardado;
        try { return await rede; } catch (e2) {
          return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Carregamento de Campo</title><body style="font-family:sans-serif;background:#070b12;color:#fff;padding:24px"><h2>Carregamento de Campo</h2><p>Sem internet e o app ainda não está guardado neste aparelho.</p><p>Abra de novo quando tiver sinal: depois disso ele funciona offline.</p><button onclick="location.reload()" style="font-size:18px;padding:10px 18px">Tentar de novo</button></body>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
      }
    }));
    return;
  }
  e.respondWith(caches.open(CACHE).then(async cache => {
    let hit = await cache.match(req, { ignoreSearch: true });
    // Abrir o app sem internet por qualquer endereço do site cai no index.html
    if (!hit && req.mode === 'navigate') hit = await cache.match('./index.html');
    const net = fetch(req, req.url.startsWith(self.location.origin) ? { cache: 'no-cache' } : {}).then(res => {
      if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
      return res;
    }).catch(() => hit || Response.error());
    return hit || net;
  }));
});
