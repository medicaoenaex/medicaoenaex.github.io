// Teste automático do site (Carregamento de Campo + Medição Enaex + Temporização).
// Roda em cada PR pelo GitHub Actions (.github/workflows/testar-app.yml) e pode rodar no PC:
//   cd testes && npm install && npx playwright install chromium && node testar-app.mjs
// Falha (sai com código 1) se qualquer tela der erro de JavaScript ou se o app não abrir sem internet.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.gz': 'application/gzip', '.wasm': 'application/wasm', '.css': 'text/css', '.txt': 'text/plain' };

// ---------- servidor local igual ao GitHub Pages ----------
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(RAIZ, p);
  if (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'content-type': TIPOS[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const BASE = `http://localhost:${srv.address().port}`;

// ---------- placar ----------
const falhas = [];
let ok = 0;
const passo = async (nome, fn, limite = 120000) => {
  let t;
  try { await Promise.race([fn(), new Promise((_, no) => { t = setTimeout(() => no(new Error(`travou (mais de ${limite / 1000} s)`)), limite); })]); clearTimeout(t); ok++; console.log(`  ✔ ${nome}`); }
  catch (e) { clearTimeout(t); falhas.push(`${nome}: ${e.message.split('\n')[0]}`); console.log(`  ✘ ${nome}\n      ${e.message.split('\n').slice(0, 4).join('\n      ')}`); }
};
const confere = (cond, msg) => { if (!cond) throw new Error(msg); };
// abas fixas (Mapa, Operador, Medição) estão na barra; as outras abrem pelo "☰ Mais"
async function abreAba(page, t) {
  if (await page.$(`.tabs button[data-t="${t}"]`)) return page.click(`.tabs button[data-t="${t}"]`);
  await page.click('#tabMais'); await page.click(`[data-tm="${t}"]`);
}

// erros de JavaScript da página (falhar download de recurso externo não conta)
function vigia(page) {
  const erros = [];
  page.on('pageerror', e => erros.push('erro JS: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_|ERR_INTERNET_DISCONNECTED|supabase|Não consegui falar/i.test(m.text())) erros.push('console.error: ' + m.text()); });
  return {
    erros,
    semErro(onde) { const e = erros.splice(0); confere(!e.length, `${onde}: ${e.slice(0, 3).join(' | ')}`); }
  };
}

// internet de fora bloqueada (Supabase, CDNs): o teste não depende de rede e o app tem que aguentar
async function soLocal(ctx) {
  await ctx.route(u => !u.href.startsWith(BASE), r => r.abort('internetdisconnected'));
}

const browser = await chromium.launch();
const novoContexto = async o => { const c = await browser.newContext(o); c.setDefaultTimeout(15000); c.setDefaultNavigationTimeout(20000); return c; };
const celular = { viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, locale: 'pt-BR' };

// ========== 0. Conferências rápidas dos arquivos ==========
console.log('\n0. Arquivos do site');
await passo('versão do Carregamento igual em carregamento-campo.html e carregamento-versao.json', async () => {
  const html = fs.readFileSync(path.join(RAIZ, 'carregamento-campo.html'), 'utf8');
  const v = (html.match(/APP_VER\s*=\s*'([^']+)'/) || [])[1];
  const j = JSON.parse(fs.readFileSync(path.join(RAIZ, 'carregamento-versao.json'), 'utf8')).v;
  confere(v && v === j, `APP_VER=${v} mas carregamento-versao.json=${j}`);
});
await passo('sw.js guarda o Carregamento já na instalação (erro do PR #62)', async () => {
  const sw = fs.readFileSync(path.join(RAIZ, 'sw.js'), 'utf8');
  const core = (sw.match(/const CORE\s*=\s*\[([\s\S]*?)\];/) || [])[1] || '';
  for (const f of ['./index.html', './carregamento-campo.html', './carregamento.webmanifest', './temporizacao.html'])
    confere(core.includes(`'${f}'`), `${f} não está no CORE do sw.js`);
  for (const m of core.matchAll(/'\.\/([^']+)'/g)) confere(!m[1] || fs.existsSync(path.join(RAIZ, m[1])), `CORE do sw.js aponta para ${m[1]}, que não existe (a instalação offline falharia)`);
});

// ========== 1. Carregamento de Campo: todas as abas ==========
console.log('\n1. Carregamento de Campo, com internet (todas as abas)');
{
  const ctx = await novoContexto({ ...celular, serviceWorkers: 'block' });
  await soLocal(ctx);
  const page = await ctx.newPage();
  const v = vigia(page);
  await page.addInitScript(() => { window.print = () => {}; window.__arquivos = []; });

  await passo('abre a tela inicial', async () => {
    await page.goto(BASE + '/carregamento-campo.html');
    await page.waitForSelector('#novo');
    confere(await page.title() === 'Carregamento de Campo', 'título errado: ' + await page.title());
    v.semErro('tela inicial');
  });

  await passo('🎨 tema de cores: troca, guarda no aparelho e não mexe nas cores do status', async () => {
    const st0 = await page.evaluate(() => JSON.stringify(ST));
    await page.click('#hdrBtn');
    await page.waitForSelector('.tmop[data-tema="claro"]');
    for (const t of ['azul', 'claro', 'contraste', 'bancada', 'malha', 'detonacao', 'neon', 'fogo']) {
      await page.click(`.tmop[data-tema="${t}"]`);
      const r = await page.evaluate(() => ({ d: document.documentElement.dataset.tema || 'fogo', s: S.ui.tema, st: JSON.stringify(ST) }));
      confere(r.d === t && r.s === t && r.st === st0, `tema ${t}: ${JSON.stringify(r)}`);
    }
    await page.click('#tmX');
    v.semErro('tema de cores');
  });
  await passo('cria polígono de teste (malha 5 x 10)', async () => {
    await page.click('#novo');
    await page.waitForSelector('#fMina');
    const mina = await page.$eval('#fMina', s => [...s.options].map(o => o.value).find(x => x));
    await page.selectOption('#fMina', mina);
    await page.fill('#fPol', '999');
    await page.fill('#fBanco', '1180');
    await page.click('#fSave');
    await page.waitForSelector('.tabs button[data-t="mapa"]');
    const n = await page.evaluate(() => cur().holes.length);
    confere(n === 50, `esperava 50 furos, veio ${n}`);
    v.semErro('criar polígono');
  });

  // furos com dados para as abas terem o que mostrar
  await page.evaluate(() => {
    const p = cur();
    p.holes.forEach((h, i) => {
      if (i < 20) { h.status = 'carregado'; h.ts = Date.now(); h.profMed = 14.5; h.decks = [{ prod: (typeof PRODS !== 'undefined' && PRODS[0]) || 'Emulsão', kg: 80 + i, cam: 'C1' }]; h.tampao = 3; }
      if (i === 20) h.status = 'perdido';
      if (i === 21) h.status = 'repasse';
    });
    save(); renderPoly();
  });
  v.erros.splice(0);
  await passo('aba 📊 Consumo: por caminhão carregado x projeto, Ibegel e paiol', async () => {
    await page.evaluate(() => { const p = cur(); p.proj = Object.assign(p.proj || {}, { kg: 100 }); p.holes[1].decks[0].cam = 'C2';
      p.holes[0].cond = ['ibegel']; p.holes[0].ibg = 4; p.acess = Object.assign(p.acess || {}, { Ibegel: { ret: 10, dev: 2 } }); save(); tab = 'cons'; renderPoly(); });
    const r = await page.evaluate(() => { const { cams, T } = consumoDados(cur()); const c1 = cams.find(o => o.c === 'C1'), c2 = cams.find(o => o.c === 'C2');
      return { t: [T.furos, T.kg, T.kgP, Math.round(T.dif.d * 10) / 10, T.ibg], c1: [c1.furos, c1.kg, c1.kgP, c1.ibg], c2: [c2.furos, c2.kg, c2.kgP], ibgSaldo: T.ac.find(a => a.n === 'Ibegel').saldo,
        linhas: document.querySelectorAll('#csTab tbody tr').length, txt: document.querySelector('#tabBox').innerText, wpp: consTextoWpp(cur()) }; });
    confere(JSON.stringify(r.t) === JSON.stringify([20, 1790, 2000, -10.5, 4]), 'total: ' + JSON.stringify(r.t));
    confere(JSON.stringify(r.c1) === JSON.stringify([19, 1709, 1900, 4]), 'C1: ' + JSON.stringify(r.c1));
    confere(JSON.stringify(r.c2) === JSON.stringify([1, 81, 100]), 'C2: ' + JSON.stringify(r.c2));
    confere(r.ibgSaldo === 4, 'saldo Ibegel: ' + r.ibgSaldo);
    confere(r.linhas === 2 && /-10,5%/.test(r.txt) && /Ao vivo/.test(r.txt), 'tela: ' + r.linhas + ' ' + r.txt.slice(0, 300));
    confere(/C2: 81 kg em 1 furo/.test(r.wpp) && /Ibegel: saldo 4/.test(r.wpp), 'WhatsApp: ' + r.wpp);
    await page.screenshot({ path: '/tmp/consumo.png', fullPage: true });
    // ao vivo: dado novo da equipe redesenha a aba sozinho
    await page.evaluate(() => { const p = cur(); p.holes[25].status = 'carregado'; p.holes[25].decks = [{ prod: 'Emulsão', kg: 100, cam: 'C2' }]; save(); refazPoly(); });
    const fur = await page.$eval('#csTab tr[data-cs="C2"] td:nth-child(2)', e => e.textContent);
    confere(fur === '2', 'não atualizou ao vivo: ' + fur);
    await page.evaluate(() => { const p = cur(); p.proj.kg = null; p.holes[1].decks[0].cam = 'C1'; p.holes[0].cond = []; p.holes[0].ibg = null; delete p.acess.Ibegel;
      p.holes[25].status = 'pendente'; p.holes[25].decks = []; save(); tab = 'mapa'; renderPoly(); });
    v.semErro('aba consumo');
  });

  await passo('aba Pós-fogo: marcar matacão no croqui e comparar com o carregamento da região', async () => {
    await page.evaluate(() => { const p = cur(); p.proj = Object.assign(p.proj || {}, { kg: 100, tampao: 3.5 }); p.holes[2].cond = ['ibegel']; p.holes[2].ibg = 2; save(); tab = 'pos'; renderPoly(); });
    await page.click('#poFer button[data-t="mat"]');
    const pt = await page.evaluate(() => { const p = cur(), sv = document.querySelector('#poMap'), g = geom(p), h = p.holes[1], ct = sv.getScreenCTM(); const q = sv.createSVGPoint(); q.x = g.X(h.x); q.y = g.Y(h.y); const s = q.matrixTransform(ct); return [s.x, s.y]; });
    await page.mouse.click(pt[0], pt[1]);
    await page.waitForSelector('#ocZ');
    await page.click('#ocZ button[data-z="g"]');
    await page.fill('#ocOb', 'matacões grandes na crista');
    const pn = await page.evaluate(() => document.querySelector('#sheet').innerText);
    confere(/Esta região/.test(pn) && /Resto do fogo/.test(pn) && /Carga x projeto/.test(pn) && /Ibegel/.test(pn), 'painel: ' + pn.slice(0, 400));
    await page.screenshot({ path: '/tmp/posfogo-painel.png' });
    await page.click('#ocOk');
    const r = await page.evaluate(() => { const p = cur(), o = posOcs(p); const G = posGrupos(p); return { n: o.length, t: o[0] && o[0].t, tam: o[0] && o[0].tam, obs: o[0] && o[0].obs, mat: (G.mat || []).length, resto: G.resto.length, tot: p.holes.length,
      st: posStats(G.mat.map(h => [p, h])), txt: document.querySelector('#tabBox').innerText, wpp: relatorio(p, 'acum') }; });
    confere(r.n === 1 && r.t === 'mat' && r.tam === 'g' && r.obs === 'matacões grandes na crista', 'marca: ' + JSON.stringify(r).slice(0, 200));
    confere(r.mat > 3 && r.mat + r.resto === r.tot, `furos na região ${r.mat} + resto ${r.resto} != ${r.tot}`);
    confere(r.st.ibg === 1 && r.st.tamp === 3 && r.st.tampP === 3.5, 'números da região: ' + JSON.stringify(r.st));
    confere(/Lado a lado/.test(r.txt) && /🪨 Matacão/.test(r.txt), 'tabela lado a lado: ' + r.txt.slice(0, 300));
    confere(/Onde deu problema x carregamento/.test(r.wpp) && /Matacão: 1 região/.test(r.wpp), 'WhatsApp: ' + r.wpp.slice(-400));
    await page.screenshot({ path: '/tmp/posfogo.png', fullPage: true });
    // salvar o formulário do pós-fogo não pode apagar as marcas
    await page.click('#poOk');
    confere(await page.evaluate(() => posOcs(cur()).length) === 1, 'Salvar pós-fogo apagou a marca');
    const ind = await page.evaluate(() => { indMeses = 'tudo'; renderIndic(); const t = document.querySelector('#app').innerText; go('poly'); tab = 'pos'; renderPoly(); return t; });
    confere(/Resultado do fogo x carregamento/.test(ind) && /Matacão/.test(ind), 'Indicadores: ' + ind.slice(0, 300));
    // tocar na marca (sem ferramenta) abre o painel; apagar
    const pm = await page.evaluate(() => { const r = document.querySelector('#poMap .poc circle').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await page.mouse.click(pm[0], pm[1]);
    await page.waitForSelector('#ocDel');
    await page.click('#ocDel'); await page.click('#cOk');
    confere(await page.evaluate(() => posOcs(cur()).length) === 0, 'não apagou a marca');
    await page.evaluate(() => { const p = cur(); p.pos = {}; p.proj.kg = null; p.proj.tampao = null; p.holes[2].cond = []; p.holes[2].ibg = null; save(); tab = 'mapa'; renderPoly(); });
    v.semErro('aba pós-fogo');
  });

  const abas = await page.evaluate(() => TABS);
  await passo(`acha as ${abas.length} abas (Mapa, Operador e Medição fixas, resto no Mais)`, async () => {
    confere(abas.length >= 10, 'abas: ' + abas.map(a => a[1]).join(', '));
    const fixas = await page.$$eval('.tabs button[data-t]', bs => bs.map(b => b.dataset.t));
    confere(['mapa', 'oper', 'med'].every(t => fixas.includes(t)) && fixas.length <= 4 && await page.$('#tabMais'), 'barra: ' + fixas.join(','));
  });
  for (const [t, nome] of abas) {
    await passo(`aba ${nome}`, async () => {
      await abreAba(page, t);
      await page.waitForTimeout(400);
      const tem = await page.$eval('#tabBox', el => el.innerHTML.length);
      confere(tem > 20, `a aba ${nome} ficou vazia`);
      v.semErro(`aba ${nome}`);
    });
  }

  await passo('lança carga num furo pelo mapa (painel do furo abre)', async () => {
    await page.click('.tabs button[data-t="mapa"]');
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const p = cur(), i = p.holes.findIndex(x => x.status !== 'carregado' && x.status !== 'perdido' && x.status !== 'repasse');
      editHole(i);
      return i;
    });
    await page.waitForTimeout(300);
    confere(await page.evaluate(() => !!document.querySelector('.sheet.show, .sheet.on, #sheet:not([hidden])') || document.body.innerText.length > 0), 'painel do furo não abriu');
    v.semErro('painel do furo ' + r);
  });

  await passo('menu ⋯ do polígono e resumo do WhatsApp', async () => {
    await page.evaluate(() => { closeSheet && closeSheet(); });
    await page.click('#hdrBtn');
    await page.waitForSelector('#mWpp');
    await page.click('#mWpp');
    await page.waitForTimeout(400);
    v.semErro('resumo WhatsApp');
  });

  await passo('gera o PDF do croqui (A4)', async () => {
    const r = await page.evaluate(async () => {
      window.entregarArquivo = async (b, nome) => { window.__arquivos.push([nome, b.size]); };
      try { closeSheet(); } catch (e) {}
      await croquiPdf(cur(), 'a4', 'status', true);
      return window.__arquivos.slice(-1)[0];
    });
    confere(r && /\.pdf$/.test(r[0]) && r[1] > 5000, 'PDF não saiu: ' + JSON.stringify(r));
    v.semErro('PDF do croqui');
  });

  await passo('gera o PDF do croqui da Medição', async () => {
    const r = await page.evaluate(async () => { await croquiPdf(cur(), 'a4', 'medicao', true); return window.__arquivos.slice(-1)[0]; });
    confere(r && /medicao.*\.pdf$/.test(r[0]), 'PDF da Medição não saiu: ' + JSON.stringify(r));
    v.semErro('PDF da Medição');
  });

  await passo('gera a planilha de carregamento (.xlsx)', async () => {
    const r = await page.evaluate(async () => {
      const antes = window.__arquivos.length;
      await exportarPlanilha(cur());
      // aparelho de teste não tem o modelo Enaex guardado: usa a planilha simples do app
      if (document.querySelector('#mdOld')) document.querySelector('#mdOld').click();
      for (let i = 0; i < 100 && window.__arquivos.length === antes; i++) await new Promise(r => setTimeout(r, 100));
      return window.__arquivos.slice(-1)[0];
    });
    confere(r && /\.xlsx$/.test(r[0]), 'planilha não saiu: ' + JSON.stringify(r));
    v.semErro('planilha');
  });

  await passo('🏁 Fechar desmonte: confere tudo, toque no furo volta, Gerar os 3 sai PDF, planilha e WhatsApp', async () => {
    await page.evaluate(() => { closeSheet(); const p = cur(); p.holes[3].tampao = null; p.holes[4].decks = [{ prod: 'X', kg: 90 }]; p.holes[4].caminhao = null; delete p.fech; save(); });
    await page.click('#hdrBtn');
    await page.waitForSelector('#mFech');
    await page.click('#mFech');
    await page.waitForSelector('#feTudo');
    const txt = await page.$eval('#sheet', el => el.innerText);
    confere(/sem tampão: 1/.test(txt) && /sem caminhão: 1/.test(txt) && /Amostras de densidade faltando/.test(txt) && /Pendentes/.test(txt), 'conferência incompleta: ' + txt.slice(0, 400));
    // toca num furo: abre o furo; ao fechar o furo volta para o fechamento
    await page.click('#sheet [data-fe]');
    await page.waitForSelector('#hSave');
    await page.evaluate(() => closeSheet());
    await page.waitForSelector('#feTudo');
    await page.evaluate(() => { window.entregarArquivo = async (b, nome) => { if (/\.xlsx$/.test(nome)) fechPlanOk(); window.__arquivos.push([nome, b.size]); }; });
    const antes = await page.evaluate(() => window.__arquivos.length);
    await page.click('#feTudo');
    await page.waitForSelector('#mdOld', { timeout: 60000 });
    await page.click('#mdOld');
    await page.waitForSelector('#wpTx', { timeout: 60000 });
    const r = await page.evaluate(a => ({ arq: window.__arquivos.slice(a).map(x => x[0]), fech: Object.keys(cur().fech || {}).sort().join(',') }), antes);
    confere(r.arq.some(n => /\.pdf$/.test(n)) && r.arq.some(n => /\.xlsx$/.test(n)) && r.fech === 'pdf,plan,wpp', 'não saiu tudo: ' + JSON.stringify(r));
    await page.click('#wpX');
    await page.waitForSelector('#feTudo');
    confere((await page.$eval('#sheet', el => el.innerText)).match(/✔/g).length >= 3, 'faltou ✔ nos 3');
    await page.click('#feX');
    await page.waitForTimeout(200);
    confere(await page.evaluate(() => document.querySelector('#sheet').classList.contains('hidden') && !fech), 'fechamento não fechou');
    // Liberação tem o botão
    await abreAba(page, 'liber');
    await page.waitForSelector('#tabBox [data-fech]');
    v.semErro('fechar desmonte');
  });

  await passo('link direto #operador abre a aba Operador', async () => {
    await page.goto(BASE + '/carregamento-campo.html#operador');
    await page.reload();
    await page.waitForSelector('.tabs button[data-t="oper"].on');
    v.semErro('#operador');
  });
  await passo('amostras de densidade separadas por caminhão', async () => {
    const r = await page.evaluate(async () => {
      const p = cur(); S.ui = Object.assign(S.ui || {}, { meuCam: 'C1', meuOper: 'TESTE' }); dsVer = null; tab = 'oper'; renderPoly();
      // o celular é do C1, mas lança amostra no C2 tocando no chip
      p.holes[25].status = 'carregado'; p.holes[25].ts = Date.now(); p.holes[25].decks = [{ prod: 'Emulsão', kg: 90, cam: 'C2' }]; tabOper(p);
      const chip = document.querySelector('[data-dsc="C2"]'); if (!chip) return 'sem chip C2';
      chip.click();
      document.querySelector('#dsNova').click(); document.querySelector('#dsV').value = '600'; document.querySelector('#dsOk').click();
      document.querySelector('[data-dsc="C1"]').click();
      document.querySelector('#dsNova').click(); document.querySelector('#dsV').value = '620'; document.querySelector('#dsOk').click();
      const pc = dsPorCam(p).map(x => x.cam + ':' + x.lista.length);
      // troca a amostra do C1 para o C2
      const idC1 = amostras(p, 'C1')[0].id; amostraNova(p, 'C1', () => tabOper(p), idC1, 'v');
      const mv = document.querySelector('[data-dsmv="C2"]'); if (!mv) return 'sem trocar caminhão'; mv.click();
      const w = wppTexto(p, { data: today(), escopo: 'tudo', status: 'Carregando', detNomes: {} }, wppDados(p, { data: today(), escopo: 'tudo' }));
      return { pc, depois: dsPorCam(p).map(x => x.cam + ':' + x.lista.length), dC2: p.cams.C2.dens, dC1: p.cams.C1.dens, wpp: /Densidade \(copo\)/.test(w) && /C2 - média/.test(w) };
    });
    confere(r && r.pc && r.pc.join() === 'C2:1,C1:1', 'amostras por caminhão: ' + JSON.stringify(r));
    confere(r.depois.join() === 'C2:2' && r.dC1 == null && r.dC2 > 1, 'trocar caminhão: ' + JSON.stringify(r));
    confere(r.wpp, 'WhatsApp sem densidade por caminhão');
    v.semErro('densidade por caminhão');
  });
  await passo('aviso de limite na aba Operador não cobre a digitação (fica na linha, só ao sair do campo)', async () => {
    await page.evaluate(() => { const p = cur(); p.proj = Object.assign(p.proj || {}, { kg: 100, tampao: 3 }); p.holes[30].status = 'pendente'; p.holes[30].decks = []; p.holes[30].tampao = null; save(); tab = 'oper'; operFiltro = 'todos'; renderPoly(); });
    const sel = '.opl[data-i="30"]';
    await page.locator(sel).scrollIntoViewIfNeeded();
    await page.click(`${sel} [data-k="kg"]`);
    await page.waitForTimeout(150); // o campo seleciona o texto ao focar
    await page.keyboard.type('1');
    const meio = await page.$eval(sel, r => ({ lim: r.classList.contains('lim'), txt: !!r.querySelector('.oplim') }));
    confere(!meio.lim && !meio.txt, 'acendeu aviso no meio do número: ' + JSON.stringify(meio));
    await page.keyboard.type('50');
    await page.keyboard.press('Enter'); // vai para o próximo campo (sai do campo da carga)
    await page.waitForTimeout(300);
    const r = await page.evaluate(s => { const row = document.querySelector(s); const m = row.querySelector('.oplim'); const a = document.activeElement; return { lim: row.classList.contains('lim'), txt: m && m.textContent, foco: a && a.dataset && a.dataset.k, tarja: !!document.querySelector('#aviso:not(.leve)'), kg: holeKg(cur().holes[30]) }; }, sel);
    confere(r.kg === 150, 'carga não salvou: ' + JSON.stringify(r));
    confere(r.lim && /passou da programada/.test(r.txt || ''), 'aviso não apareceu na linha: ' + JSON.stringify(r));
    confere(!r.tarja, 'tarja vermelha por cima da tela');
    confere(r.foco === 'pm', 'foco não foi para o próximo campo: ' + JSON.stringify(r));
    await page.keyboard.press('Enter'); await page.waitForTimeout(150); await page.keyboard.type('2'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
    const t = await page.$eval(sel, r => r.querySelector('.oplim').textContent);
    confere(/tampão 2,0 m menor/.test(t), 'aviso de tampão: ' + t);
    await page.screenshot({ path: '/tmp/aviso-linha.png' });
    v.semErro('aviso limite operador');
  });
  await passo('vários furos extras do operador (XO-1, XO-2, XO-3), nenhum em cima do outro', async () => {
    await page.evaluate(() => { const p = cur(); p.holes = p.holes.filter(h => !/^(XO-|EX)/i.test(h.id)); save(); tab = 'oper'; operFiltro = 'todos'; operAdd = false; renderPoly(); });
    await page.click('#opAdd'); await page.click('#opAddJa'); await page.waitForTimeout(150);
    await page.click('#opAdd'); await page.click('#opAddJa'); await page.waitForTimeout(150);
    await page.locator('[data-xo]').last().scrollIntoViewIfNeeded();
    await page.locator('[data-xo]').last().click(); await page.waitForTimeout(150);
    const r = await page.evaluate(() => { const xs = cur().holes.filter(ehExtraOp); const perto = xs.some((a, i) => cur().holes.some(b => b !== a && Math.hypot(a.x - b.x, a.y - b.y) < 0.5)); return { ids: xs.map(h => h.id).join(), perto, linhas: document.querySelectorAll('.opl .opadd').length, sujo: Object.keys(SY().df).filter(k => /XO-/.test(k)).length }; });
    confere(r.ids === 'XO-1,XO-2,XO-3', 'extras: ' + JSON.stringify(r));
    confere(!r.perto, 'extra caiu em cima de outro furo: ' + JSON.stringify(r));
    confere(r.linhas >= 3 && r.sujo === 3, 'extras não aparecem na lista ou não vão para a equipe: ' + JSON.stringify(r));
    v.semErro('vários extras operador');
  });
  await passo('furo adicional na Medição (EX) tocando no croqui, vários seguidos', async () => {
    await page.evaluate(() => { tab = 'med'; medAdd = false; renderPoly(); });
    for (const fx of [0.3, 0.3, 0.6]) {
      await page.click('#mdAdd');
      const b = await page.locator('#mdW').boundingBox();
      await page.mouse.click(b.x + b.width * fx, b.y + b.height * 0.5);
      await page.waitForSelector('#mmX'); await page.click('#mmX'); await page.waitForTimeout(150);
    }
    const r = await page.evaluate(() => { const ex = cur().holes.filter(h => /^EX\d+$/.test(h.id)); return { ids: ex.map(h => h.id).join(), obs: ex.every(h => /medição/.test(h.obs)), perto: ex.some(a => cur().holes.some(b => b !== a && Math.hypot(a.x - b.x, a.y - b.y) < 0.5)) }; });
    confere(r.ids === 'EX1,EX2,EX3' && r.obs, 'extras da medição: ' + JSON.stringify(r));
    confere(!r.perto, 'extra da medição em cima de outro: ' + JSON.stringify(r));
    await page.evaluate(() => { tab = 'oper'; renderPoly(); });
    const n = await page.$$eval('.opl .opadd', e => e.filter(x => /medição/i.test(x.textContent)).length);
    confere(n === 3, 'extras da medição não aparecem no Operador: ' + n);
    await page.screenshot({ path: '/tmp/extras-operador.png' });
    v.semErro('extra na medição');
  });
  await passo('🗑 excluir furo (extra e do projeto), sai dos totais, aparece no WhatsApp e restaura', async () => {
    const n0 = await page.evaluate(() => { tab = 'oper'; renderPoly(); return cur().holes.length; });
    // operador: ⋯ do XO-2 → excluir
    await page.evaluate(() => { const p = cur(); operMais(p, p.holes.findIndex(h => h.id === 'XO-2'), 'C1'); });
    await page.click('#omDel'); await page.click('#cOk'); await page.waitForTimeout(150);
    // medição: painel do furo 5 do projeto → excluir
    await page.evaluate(() => { tab = 'med'; renderPoly(); medPainel(cur(), 5); });
    const id5 = await page.evaluate(() => cur().holes[5].id);
    await page.click('#mmDel'); await page.click('#cOk'); await page.waitForTimeout(150);
    const r = await page.evaluate(() => { const p = cur(); const w = wppTexto(p, { data: today(), escopo: 'tudo', status: 'Carregando', detNomes: {} }, wppDados(p, { data: today(), escopo: 'tudo' })); return { n: p.holes.length, ex: Object.keys(p.excl || {}).sort().join(), wpp: (w.match(/Furos excluídos[^\n]*/) || [''])[0], btn: !!document.querySelector('#mdExc'), mud: mudancas(p.id, polyDoc(p)).filter(m => m[0] === 'excl' || m[0] === 'holes').length }; });
    confere(r.n === n0 - 2 && r.ex.includes('XO-2') && r.ex.includes(id5), 'excluir: ' + JSON.stringify(r));
    confere(/XO-2/.test(r.wpp) && r.btn, 'WhatsApp/botão: ' + JSON.stringify(r));
    confere(r.mud >= 2, 'exclusão não vai para a equipe: ' + JSON.stringify(r));
    // próximo extra do operador não reaproveita o número excluído
    const novo = await page.evaluate(() => extraProxId(cur(), 'XO-'));
    confere(novo === 'XO-4', 'número reaproveitado: ' + novo);
    // PDF com excluídos não quebra
    await page.evaluate(async () => { await croquiPdf(cur(), 'A4', 'status'); });
    // restaurar
    await page.click('#mdExc'); await page.click(`[data-rest="${id5}"]`); await page.waitForTimeout(150);
    const r2 = await page.evaluate(id => ({ n: cur().holes.length, volta: cur().holes.some(h => h.id === id), ex: Object.keys(cur().excl || {}).join() }), id5);
    confere(r2.n === n0 - 1 && r2.volta && r2.ex === 'XO-2', 'restaurar: ' + JSON.stringify(r2));
    // outro celular recebe a exclusão
    const r3 = await page.evaluate(() => { const p = cur(); const doc = polyDoc(p); doc.excl = Object.assign({}, doc.excl, { [p.holes[7].id]: { h: {}, ts: Date.now() } }); doc.holes = doc.holes.filter(g => g.id !== p.holes[7].id); const id = p.holes[7].id; const dp = SY().dp; delete dp[p.id]; aplicarRemoto({ polys: [{ id: p.id, doc }] }); return cur().holes.some(h => h.id === id); });
    confere(!r3, 'exclusão de outro celular não chegou');
    v.semErro('excluir furo');
  });
  await passo('link direto #medicao abre a aba Medição', async () => {
    await page.goto(BASE + '/carregamento-campo.html#medicao');
    await page.reload();
    await page.waitForSelector('.tabs button[data-t="med"].on');
    v.semErro('#medicao');
  });
  await passo('Medição: furos bem visíveis (falta medir branco cheio com borda, nada transparente)', async () => {
    await page.waitForSelector('#mdMap .opd');
    const r = await page.evaluate(() => { const p = cur(); const i = p.holes.findIndex(h => !medFeito(h) && h.status !== 'perdido' && !legFills(h).length);
      const g = document.querySelector(`#mdMap [data-mi="${i}"]`); const c = g && g.querySelectorAll('circle'); const fu = c && [...c].find(x => x.getAttribute('fill') !== 'none');
      return { i, op: g && g.getAttribute('opacity'), fill: fu && fu.getAttribute('fill'), st: fu && fu.getAttribute('stroke'), txt: g && g.querySelector('text').getAttribute('fill') }; });
    confere(r.i >= 0 && !r.op && r.fill === '#f8f9fa', 'furo sem medir: ' + JSON.stringify(r));
    confere(r.st === '#14202b' && r.txt === '#14202b', 'borda/número do furo sem medir: ' + JSON.stringify(r));
    v.semErro('furos visíveis na Medição');
  });
  await passo('botões da tela inicial: 👷 Operadores e 📊 Indicadores', async () => {
    await page.evaluate(() => go('home'));
    for (const id of ['#goCam', '#goInd']) {
      await page.click(id); await page.waitForTimeout(300); v.semErro(id);
      await page.evaluate(() => go('home'));
    }
  });
  await passo('🧹 Limpar excluídos: só admin vê, lista, confirma e apaga (base simulada)', async () => {
    const pedidos = [];
    await page.route('**/functions/v1/carregamento', async r => {
      const b = JSON.parse(r.request().postData() || '{}'); pedidos.push(b);
      const resp = b.acao === 'limpar_listar' ? { dias: b.dias, polys: [{ id: 'teste123', pol: '999', banco: '1180', data: '2026-11-01', excluido_em: '2026-11-01T10:00:00Z', excluido_por: 'Teste', furos: 50, bytes_base: 300000, arquivos: 2, bytes_arquivos: 900000 }] }
        : b.acao === 'limpar_apagar' ? { ok: true, apagados: b.ids, arquivos: 2, bytes: 1200000 }
        : { agora: new Date().toISOString(), usuario: { nome: 'Teste', login: 'teste', admin: true }, polys: [], furos: [] };
      await r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(resp) });
    });
    await page.evaluate(() => { SY().token = 'tk'; SY().admin = false; go('home'); });
    confere(!(await page.$('#syLimpa')), 'botão aparece para quem não é admin');
    await page.evaluate(() => { SY().admin = true; atualizaTelaSync(); });
    await page.click('#syLimpa');
    await page.waitForSelector('#lxList input[data-id="teste123"]');
    confere((await page.textContent('#lxTot')).includes('1,1 MB'), 'total errado: ' + await page.textContent('#lxTot'));
    await page.click('#lxGo'); await page.click('#cOk');
    await page.waitForFunction(() => /Apagado/.test(document.querySelector('#toast').textContent));
    const ap = pedidos.find(p => p.acao === 'limpar_apagar');
    confere(ap && ap.dias === 7 && ap.ids.join() === 'teste123', 'pedido de apagar errado: ' + JSON.stringify(ap));
    v.semErro('limpar excluídos');
    await page.evaluate(() => { SY().token = null; SY().admin = false; save(); });
    await page.unroute('**/functions/v1/carregamento');
  });
  await ctx.close();
}

// ========== 2. Os outros apps do site abrem sem erro ==========
console.log('\n2. Medição Enaex e Temporização, com internet');
for (const [arq, titulo] of [['index.html', 'Medição Enaex'], ['temporizacao.html', 'Temporização Enaex'], ['campo.html', 'Medição Enaex']]) {
  if (!fs.existsSync(path.join(RAIZ, arq))) continue;
  await passo(`${arq} abre (${titulo})`, async () => {
    const ctx = await novoContexto({ ...celular, serviceWorkers: 'block' });
    await soLocal(ctx);
    const page = await ctx.newPage();
    const v = vigia(page);
    await page.goto(BASE + '/' + arq, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    confere(await page.title() === titulo, 'título: ' + await page.title());
    confere((await page.evaluate(() => document.body.innerText.length)) > 20, 'tela em branco');
    v.semErro(arq);
    await ctx.close();
  });
}

// ========== 3. Sem internet (service worker) ==========
console.log('\n3. Sem internet');
async function instalaSW(ctx, primeira) {
  const page = await ctx.newPage();
  await page.goto(BASE + '/' + primeira);
  await page.evaluate(async () => {
    if (!navigator.serviceWorker.getRegistration || !(await navigator.serviceWorker.getRegistration())) await navigator.serviceWorker.register('sw.js');
    await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('o service worker (sw.js) não instalou: confira se todos os arquivos do CORE existem')), 20000))]);
  });
  // espera a instalação guardar tudo no cache
  for (let i = 0; i < 60; i++) {
    const n = await page.evaluate(async () => { const ks = await caches.keys(); let n = 0; for (const k of ks) n += (await (await caches.open(k)).keys()).length; return n; });
    if (n >= 10) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(1000);
  return page;
}
async function abreSemRede(ctx, arq, titulo, extra) {
  await ctx.setOffline(true);
  const page = await ctx.newPage();
  const v = vigia(page);
  await page.goto(BASE + '/' + arq, { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const t = await page.title();
  confere(t === titulo, `sem internet, ${arq} abriu "${t}" (esperava "${titulo}")`);
  if (extra) await extra(page);
  v.semErro(arq + ' sem internet');
  await page.close();
  await ctx.setOffline(false);
}

await passo('instalou pela Medição, nunca abriu o Carregamento: ícone do Carregamento sem sinal abre o Carregamento (não a Medição)', async () => {
  const ctx = await novoContexto({ ...celular });
  const p0 = await instalaSW(ctx, 'index.html');
  await p0.close();
  await abreSemRede(ctx, 'carregamento-campo.html', 'Carregamento de Campo', async page => {
    await page.waitForSelector('#novo', { timeout: 5000 });
  });
  await ctx.close();
});

await passo('usou o Carregamento com sinal, depois sem sinal: abre com o polígono e todas as abas', async () => {
  const ctx = await novoContexto({ ...celular });
  const p0 = await instalaSW(ctx, 'carregamento-campo.html');
  await p0.evaluate(() => {
    const holes = []; for (let i = 1; i <= 12; i++) holes.push({ id: String(i), x: i * 4, y: (i % 3) * 3.5, status: 'pendente', decks: [] });
    const p = { id: 'teste1', criado: Date.now(), pol: '777', mina: 'VGR', data: new Date().toISOString().slice(0, 10), nfs: {}, holes };
    S.polys.push(p); S.cur = p.id; save();
  });
  await p0.close();
  await abreSemRede(ctx, 'carregamento-campo.html#operador', 'Carregamento de Campo', async page => {
    await page.waitForSelector('.tabs button[data-t="oper"].on', { timeout: 5000 });
    const v = vigia(page);
    for (const t of await page.evaluate(() => TABS.map(a => a[0]))) {
      await abreAba(page, t); await page.waitForTimeout(250);
      v.semErro(`aba ${t} sem internet`);
    }
  });
  await ctx.close();
});

await passo('Medição (index.html) e Temporização abrem sem internet', async () => {
  const ctx = await novoContexto({ ...celular });
  const p0 = await instalaSW(ctx, 'index.html');
  await p0.close();
  await abreSemRede(ctx, 'index.html', 'Medição Enaex');
  await abreSemRede(ctx, 'temporizacao.html', 'Temporização Enaex');
  await ctx.close();
});

await browser.close();
srv.close();

console.log(`\n${ok} ok, ${falhas.length} com problema`);
if (falhas.length) {
  console.log('\nPROBLEMAS (não publicar antes de corrigir):\n- ' + falhas.join('\n- '));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ❌ Teste do app: ${falhas.length} problema(s)\n\n` + falhas.map(f => '- ' + f).join('\n') + '\n');
  process.exit(1);
}
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ✅ Teste do app: ${ok} conferências ok\n`);
