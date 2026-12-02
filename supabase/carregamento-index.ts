// API do app Carregamento de Campo. Faz o próprio login (login + senha) e grava com a service role.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
};
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const enc = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");

async function pbkdf2(senha: string, salt: Uint8Array, iter: number) {
  const k = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, k, 256));
}
async function hashSenha(senha: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16)); const it = 100000;
  return `pbkdf2$${it}$${b64(salt)}$${b64(await pbkdf2(senha, salt, it))}`;
}
async function confere(senha: string, h: string) {
  const [t, it, s, d] = h.split("$"); if (t !== "pbkdf2") return false;
  const x = await pbkdf2(senha, unb64(s), +it); const y = unb64(d);
  if (x.length !== y.length) return false; let r = 0; for (let i = 0; i < x.length; i++) r |= x[i] ^ y[i]; return r === 0;
}
const sha = async (t: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(t)));
const normLogin = (s: unknown) => String(s ?? "").trim().toLowerCase();

// Junta o documento do polígono campo a campo: só os caminhos que o celular mudou substituem o que está na base.
// Caminho: [campo] | [campo, subchave] (ex.: ["cams","UMT 1045"]) | ["holes", idDoFuro]
// deno-lint-ignore no-explicit-any
function mesclarDoc(srv: any, cli: any, mud: unknown[]) {
  const d = JSON.parse(JSON.stringify(srv || {}));
  for (const p of mud) {
    if (!Array.isArray(p) || !p.length || p.length > 2) continue;
    const k = String(p[0]);
    if (k === "holes" && p.length === 2) {
      const id = String(p[1]);
      const arr = Array.isArray(d.holes) ? d.holes : (d.holes = []);
      // deno-lint-ignore no-explicit-any
      const i = arr.findIndex((h: any) => h && String(h.id) === id);
      // deno-lint-ignore no-explicit-any
      const v = (Array.isArray(cli.holes) ? cli.holes : []).find((h: any) => h && String(h.id) === id);
      if (v) { if (i >= 0) arr[i] = v; else arr.push(v); } else if (i >= 0) arr.splice(i, 1);
      continue;
    }
    if (p.length === 2) {
      const s = String(p[1]);
      const v = cli[k] && typeof cli[k] === "object" ? cli[k][s] : undefined;
      if (!d[k] || typeof d[k] !== "object" || Array.isArray(d[k])) d[k] = {};
      if (v === undefined) delete d[k][s]; else d[k][s] = v;
      continue;
    }
    if (cli[k] === undefined) delete d[k]; else d[k] = cli[k];
  }
  return d;
}

// Furo lançado por vários caminhões ao mesmo tempo (mesma regra de juntaFuro no carregamento-campo.html).
// ex = versão que está na base, inc = a que o celular mandou, mud = campos que o celular mudou, dk = caminhões cujos decks ele mexeu.
// O deck de outro caminhão nunca é apagado; se dois caminhões lançaram o mesmo nº de deck, o que lançou antes fica com o deck de baixo.
const numBr = (v: unknown) => { if (v == null || v === "") return null; if (typeof v === "number") return isNaN(v) ? null : v; let t = String(v).replace(/\s/g, ""); if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, ""); else t = t.replace(",", "."); const n = parseFloat(t); return isNaN(n) ? null : n; };
// deno-lint-ignore no-explicit-any
function juntaFuro(ex: any, inc: any, mud: string[], dk: string[]) {
  ex = ex || {}; inc = inc || {}; mud = mud || []; dk = dk || []; const d = JSON.parse(JSON.stringify(ex));
  // deno-lint-ignore no-explicit-any
  const tem = (x: any) => !!x && ((numBr(x.kg) || 0) > 0 || !!x.prod);
  for (const f of mud) if (!["decks", "caminhao", "hist", "ts", "por"].includes(f) && f in inc) d[f] = inc[f];
  let cam = mud.includes("caminhao") ? (inc.caminhao ?? "") : (ex.caminhao ?? "");
  if (dk.length) {
    // deno-lint-ignore no-explicit-any
    const nor = (o: any) => (Array.isArray(o.decks) ? o.decks : []).map((x: any) => tem(x) ? { ...x, cam: x.cam || o.caminhao || "" } : { ...x });
    // deno-lint-ignore no-explicit-any
    const E = nor(ex), I = nor(inc), res: any[] = [];
    // deno-lint-ignore no-explicit-any
    E.forEach((x: any, i: number) => { if (tem(x) && !dk.includes(x.cam)) res[i] = x; });
    // deno-lint-ignore no-explicit-any
    // dois caminhões no mesmo nº de deck: quem lançou antes (ts menor) fica com o deck de baixo
    const te0 = +ex.ts || 0, ti0 = +inc.ts || 0;
    // deno-lint-ignore no-explicit-any
    I.forEach((x: any, i: number) => { if (!tem(x) || !dk.includes(x.cam)) return; if (res[i] && ti0 < te0) { res.splice(i, 0, x); return; } let j = i; while (res[j]) j++; res[j] = x; });
    for (let i = 0; i < res.length; i++) if (!res[i]) res[i] = { prod: "", kg: null };
    while (res.length && !tem(res[res.length - 1])) res.pop();
    const cs = res.filter(tem).map((x) => x.cam).filter(Boolean); if (cs.length && !cs.includes(cam)) cam = cs[0];
    res.forEach((x) => { if (!x.cam || x.cam === cam) delete x.cam; }); d.decks = res;
  }
  d.caminhao = cam;
  const vis = new Set<string>();
  // deno-lint-ignore no-explicit-any
  d.hist = [...(ex.hist || []), ...(inc.hist || [])].filter((x: any) => { if (!x) return false; const q = JSON.stringify([x.ts, x.t, x.por]); if (vis.has(q)) return false; vis.add(q); return true; }).sort((a: any, b: any) => (a.ts || 0) - (b.ts || 0)).slice(-20);
  const te = +ex.ts || 0, ti = +inc.ts || 0; d.ts = Math.max(te, ti) || null; d.por = ti >= te ? (inc.por ?? ex.por ?? null) : (ex.por ?? null);
  return d;
}
// deno-lint-ignore no-explicit-any
async function juntarComBase(furos: any[]) {
  // deno-lint-ignore no-explicit-any
  const porPoly = new Map<string, any[]>();
  for (const f of furos) if (f && Array.isArray(f.mud) && typeof f.poly_id === "string") { const a = porPoly.get(f.poly_id) || []; a.push(f); porPoly.set(f.poly_id, a); }
  for (const [pid, lista] of porPoly) {
    for (let i = 0; i < lista.length; i += 150) {
      const parte = lista.slice(i, i + 150);
      const { data } = await sb.from("carreg_furos").select("furo_id,doc,ts").eq("poly_id", pid).in("furo_id", parte.map((f) => String(f.furo_id)));
      // deno-lint-ignore no-explicit-any
      const ex = new Map((data ?? []).map((r: any) => [String(r.furo_id), r]));
      for (const f of parte) {
        // deno-lint-ignore no-explicit-any
        const r: any = ex.get(String(f.furo_id));
        if (r) { f.doc = juntaFuro(r.doc, f.doc, f.mud.map(String), Array.isArray(f.dk) ? f.dk.map(String) : []); f.ts = Math.max(+r.ts || 0, +f.ts || 0); }
      }
    }
  }
  for (const f of furos) if (f) { delete f.mud; delete f.dk; }
}

async function novaSessao(u: { id: number; nome: string; login: string }) {
  const tok = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  await sb.from("carreg_sessoes").insert({ token_hash: await sha(tok), usuario_id: u.id, expira_em: new Date(Date.now() + 60 * 864e5).toISOString() });
  return { token: tok, nome: u.nome, login: u.login };
}
async function usuarioDoToken(tok: unknown) {
  if (!tok) return null;
  const { data } = await sb.from("carreg_sessoes").select("expira_em, carreg_usuarios(id,nome,login,ativo)").eq("token_hash", await sha(String(tok))).maybeSingle();
  // deno-lint-ignore no-explicit-any
  const u: any = data?.carreg_usuarios;
  if (!data || !u || !u.ativo || new Date(data.expira_em) < new Date()) return null;
  return u as { id: number; nome: string; login: string };
}

// Admin (botão Limpar excluídos): logins em carreg_config chave "admins", separados por vírgula. Sem a chave, só "rodrigo".
async function ehAdmin(u: { login: string }) {
  const { data } = await sb.from("carreg_config").select("valor").eq("chave", "admins").maybeSingle();
  return String(data?.valor ?? "rodrigo").split(",").map(normLogin).filter(Boolean).includes(normLogin(u.login));
}
// Arquivos do polígono no bucket (croqui + pastas de fotos dos furos)
// deno-lint-ignore no-explicit-any
async function arquivosDoPoly(st: any, pid: string) {
  const out: string[] = [];
  const { data } = await st.list(pid, { limit: 1000 });
  for (const o of data ?? []) {
    if (o.id) { out.push(`${pid}/${o.name}`); continue; }
    const { data: fs } = await st.list(`${pid}/${o.name}`, { limit: 1000 });
    // deno-lint-ignore no-explicit-any
    for (const x of fs ?? []) if ((x as any).id) out.push(`${pid}/${o.name}/${x.name}`);
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Use POST" }, 405);
  // deno-lint-ignore no-explicit-any
  let b: any; try { b = await req.json(); } catch { return json({ erro: "JSON inválido" }, 400); }
  try {
    if (b.acao === "cadastrar") {
      const login = normLogin(b.login), nome = String(b.nome ?? "").trim(), senha = String(b.senha ?? "");
      if (!/^[a-z0-9._-]{3,30}$/.test(login)) return json({ erro: "Login: 3 a 30 letras/números, sem espaço" }, 400);
      if (!nome || senha.length < 6) return json({ erro: "Informe o nome e uma senha com pelo menos 6 caracteres" }, 400);
      const { data: cfg } = await sb.from("carreg_config").select("valor").eq("chave", "codigo_equipe").single();
      if (!cfg || String(b.codigo ?? "").trim().toUpperCase() !== cfg.valor) return json({ erro: "Código da equipe errado" }, 403);
      const { data: u, error } = await sb.from("carreg_usuarios").insert({ login, nome, senha_hash: await hashSenha(senha) }).select("id,nome,login").single();
      if (error) return json({ erro: error.code === "23505" ? "Esse login já existe" : "Não foi possível cadastrar" }, 400);
      return json(await novaSessao(u));
    }
    if (b.acao === "entrar") {
      const { data: u } = await sb.from("carreg_usuarios").select("id,nome,login,senha_hash,ativo").eq("login", normLogin(b.login)).maybeSingle();
      if (!u || !u.ativo || !(await confere(String(b.senha ?? ""), u.senha_hash))) return json({ erro: "Login ou senha errados" }, 401);
      return json(await novaSessao(u));
    }
    if (b.acao === "sync") {
      const u = await usuarioDoToken(b.token);
      if (!u) return json({ erro: "Sessão expirada, entre de novo", sair: true }, 401);
      const agora = new Date().toISOString();
      const polys = Array.isArray(b.polys) ? b.polys.slice(0, 200) : [];
      for (const p of polys) {
        if (!p || typeof p.id !== "string" || typeof p.doc !== "object") continue;
        const { data: ex } = await sb.from("carreg_polys").select("id,doc").eq("id", p.id).maybeSingle();
        // com a lista do que mudou, junta campo a campo; sem ela (app antigo), substitui o documento
        const doc = ex && !p.excluido && Array.isArray(p.mud) ? mesclarDoc(ex.doc, p.doc, p.mud) : p.doc;
        const row = { id: p.id, doc, excluido: !!p.excluido, atualizado_por: u.nome, atualizado_em: new Date().toISOString() };
        if (ex) await sb.from("carreg_polys").update(row).eq("id", p.id);
        else await sb.from("carreg_polys").insert({ ...row, criado_por: u.nome });
      }
      const furos = Array.isArray(b.furos) ? b.furos.slice(0, 5000) : [];
      if (furos.length) { await juntarComBase(furos); const { error } = await sb.rpc("carreg_salvar_furos", { p_furos: furos, p_por: u.nome }); if (error) throw error; }
      const desde = b.desde ? new Date(new Date(b.desde).getTime() - 5000).toISOString() : "1970-01-01T00:00:00Z";
      const { data: rp } = await sb.from("carreg_polys").select("id,doc,excluido,criado_por,atualizado_por,atualizado_em").gt("atualizado_em", desde).limit(500);
      const rf: unknown[] = []; let from = 0;
      while (true) {
        const { data } = await sb.from("carreg_furos").select("poly_id,furo_id,doc,ts,atualizado_por,atualizado_em").gt("atualizado_em", desde).order("atualizado_em").range(from, from + 999);
        if (!data || !data.length) break; rf.push(...data); if (data.length < 1000 || rf.length >= 20000) break; from += 1000;
      }
      return json({ agora, usuario: { nome: u.nome, login: u.login, admin: await ehAdmin(u) }, polys: rp ?? [], furos: rf });
    }
    // Limpar excluídos: apaga DE VEZ polígonos marcados como excluídos há mais de 7 dias (furos + croqui + fotos). Só admin.
    if (b.acao === "limpar_listar" || b.acao === "limpar_apagar") {
      const u = await usuarioDoToken(b.token);
      if (!u) return json({ erro: "Sessão expirada, entre de novo", sair: true }, 401);
      if (!(await ehAdmin(u))) return json({ erro: "Só o administrador pode limpar os excluídos" }, 403);
      const dias = Math.max(7, Math.floor(Number(b.dias) || 7)); // nunca menos de 1 semana
      const { data: lista, error } = await sb.rpc("carreg_excluidos", { p_dias: dias });
      if (error) throw error;
      if (b.acao === "limpar_listar") return json({ dias, polys: lista ?? [] });
      // só apaga o que o app mostrou E que continua excluído há mais de N dias (confere de novo na base)
      const pedidos = new Set((Array.isArray(b.ids) ? b.ids : []).map(String));
      const st = sb.storage.from("carreg-fotos");
      const apagados: string[] = []; let bytes = 0, arquivos = 0;
      // deno-lint-ignore no-explicit-any
      for (const p of (lista ?? []) as any[]) {
        if (!pedidos.has(p.id) || !/^[A-Za-z0-9_-]{3,40}$/.test(p.id)) continue;
        const { data: ok, error: e2 } = await sb.rpc("carreg_apagar_excluido", { p_id: p.id, p_dias: dias });
        if (e2) throw e2;
        if (!ok) continue;
        const arqs = await arquivosDoPoly(st, p.id);
        for (let i = 0; i < arqs.length; i += 100) await st.remove(arqs.slice(i, i + 100));
        apagados.push(p.id); arquivos += arqs.length; bytes += (+p.bytes_base || 0) + (+p.bytes_arquivos || 0);
      }
      console.log(`limpar_apagar por ${u.login}: ${apagados.length} polígono(s), ${arquivos} arquivo(s)`);
      return json({ ok: true, apagados, arquivos, bytes });
    }
    if (b.acao === "foto_enviar" || b.acao === "foto_listar" || b.acao === "foto_apagar" || b.acao === "croqui_enviar" || b.acao === "croqui_url") {
      const u = await usuarioDoToken(b.token);
      if (!u) return json({ erro: "Sessão expirada, entre de novo", sair: true }, 401);
      const pid = String(b.poly_id ?? ""); if (!/^[A-Za-z0-9_-]{3,40}$/.test(pid)) return json({ erro: "Polígono inválido" }, 400);
      const st = sb.storage.from("carreg-fotos");
      // croqui de fundo / foto do drone do polígono: um arquivo por polígono, fora das pastas dos furos
      if (b.acao === "croqui_enviar") {
        if (typeof b.img !== "string" || b.img.length > 12_000_000) return json({ erro: "Croqui inválido ou grande demais" }, 400);
        const bytes = Uint8Array.from(atob(b.img), c => c.charCodeAt(0));
        const { error } = await st.upload(`${pid}/_croqui.jpg`, bytes, { contentType: "image/jpeg", upsert: true });
        if (error) throw error;
        return json({ ok: true });
      }
      if (b.acao === "croqui_url") {
        const { data } = await st.createSignedUrl(`${pid}/_croqui.jpg`, 3600);
        return json({ url: data?.signedUrl ?? null });
      }
      const pasta = (f: string) => `${pid}/${encodeURIComponent(f).replace(/%/g, "~")}`;
      const furoDe = (s: string) => decodeURIComponent(s.replace(/~/g, "%"));
      if (b.acao === "foto_enviar") {
        const fid = String(b.furo_id ?? "").slice(0, 60), ts = Math.floor(Number(b.ts));
        if (!fid || !ts || typeof b.img !== "string" || b.img.length > 4_000_000) return json({ erro: "Foto inválida" }, 400);
        const bytes = Uint8Array.from(atob(b.img), c => c.charCodeAt(0));
        const { error } = await st.upload(`${pasta(fid)}/${ts}_${u.id}.jpg`, bytes, { contentType: "image/jpeg", upsert: true });
        if (error) throw error;
        return json({ ok: true });
      }
      if (b.acao === "foto_apagar") {
        const fid = String(b.furo_id ?? ""), ts = String(Math.floor(Number(b.ts)));
        const { data } = await st.list(pasta(fid), { limit: 1000 });
        const rm = (data ?? []).filter(o => o.name.startsWith(ts + "_")).map(o => `${pasta(fid)}/${o.name}`);
        if (rm.length) await st.remove(rm);
        return json({ ok: true });
      }
      const { data: dirs } = await st.list(pid, { limit: 1000 });
      const paths: { furo_id: string; ts: number; uid: number; path: string }[] = [];
      for (const d of dirs ?? []) {
        if (d.id) continue; // só pastas (furos)
        const { data: fs } = await st.list(`${pid}/${d.name}`, { limit: 1000 });
        for (const f of fs ?? []) { const m = f.name.match(/^(\d+)_(\d+)\.jpg$/); if (m) paths.push({ furo_id: furoDe(d.name), ts: +m[1], uid: +m[2], path: `${pid}/${d.name}/${f.name}` }); }
      }
      const urls = paths.length ? (await st.createSignedUrls(paths.map(p => p.path), 3600)).data ?? [] : [];
      const ids = [...new Set(paths.map(p => p.uid))];
      const nomes = new Map<number, string>();
      if (ids.length) { const { data: us } = await sb.from("carreg_usuarios").select("id,nome").in("id", ids); (us ?? []).forEach(x => nomes.set(x.id, x.nome)); }
      return json({ fotos: paths.map((p, i) => ({ furo_id: p.furo_id, ts: p.ts, por: nomes.get(p.uid) ?? "", url: urls[i]?.signedUrl ?? "" })).filter(f => f.url) });
    }
    return json({ erro: "Ação desconhecida" }, 400);
  } catch (e) {
    console.error(e);
    return json({ erro: "Erro no servidor" }, 500);
  }
});
