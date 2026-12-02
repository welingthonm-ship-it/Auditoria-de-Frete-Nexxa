/* Motor de auditoria de fretes — lê as planilhas (como matrizes de linhas) e gera o resultado.
   Usado pelo portal no navegador e nos testes em Node. */
(function (root) {
  'use strict';

  // ---------- utilitários ----------
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').trim();
  const isBlank = v => v == null || (typeof v === 'string' && v.trim() === '');

  // número em formato BR ("3.501,998") ou número puro
  function num(v) {
    if (v == null) return NaN;
    if (typeof v === 'number') return v;
    let s = String(v).replace(/R\$| |\s/g, '');
    if (!s) return NaN;
    if (/,/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }
  const n0 = v => { const n = num(v); return Number.isFinite(n) ? n : 0; };

  // data → "AAAA-MM-DD" (serial do Excel, Date, "dd/mm/aaaa" ou ISO)
  function day(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v)) {
      return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
    }
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v + 1e-6) * 86400000);
      return d.toISOString().slice(0, 10);
    }
    const s = String(v).trim();
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return y + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0'); }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    return '';
  }

  const rotaCode = r => norm(r).replace(/\s/g, '');
  const rotaBase = r => rotaCode(r).replace(/-[A-Z0-9]{1,3}$/, '');
  // transportadoras que operam crossdocking: ficam fora da conferência com a tabela de rotas
  const CROSSDOCK = [/CARIOCARGA/i];
  const GENERIC = /^(BACKUP|COLETA|REPO|EXTRA|REENT|TRANSF|APOIO|AVULS)/;
  function genericCat(code) {
    const c = rotaCode(code);
    if (/^REPO/.test(c)) return 'Reposição';
    if (/^EXTRA/.test(c)) return 'Rota extra';
    if (/^REENT/.test(c)) return 'Reentrega';
    if (/^COLETA/.test(c)) return 'Coleta';
    if (/^BACKUP/.test(c)) return 'Backup';
    return 'Outros lançamentos';
  }
  const MODAIS = ['FIORINO', 'HR', 'VC', 'TQ', 'TC', 'TR', 'BT', 'SR'];
  // modal pelo código da rota (AA + MM + nnn). TF = transferência em carreta.
  function modalFromCode(code) {
    const c = rotaCode(code);
    if (!/^[A-Z]{4}\d/.test(c)) return '';
    const m = c.slice(2, 4);
    if (m === 'TF') return 'SR';
    if (m === 'FI') return 'FIORINO';
    return MODAIS.includes(m) ? m : '';
  }
  // tipo de veículo → modal (padrão; APOIO da base sobrescreve)
  const TIPO_MODAL = { 'TRUCK': 'TR', 'BITRUCK': 'TR', 'TOCO': 'TR', 'CAVALO': 'SR', 'CARRETA': 'SR', 'VAN': 'HR', 'HR': 'HR', 'VUC': 'VC', '3/4': 'TQ', 'TQ': 'TQ', 'FIORINO': 'FIORINO' };
  const CAP_PADRAO = { FIORINO: 300, HR: 500, VC: 1700, TQ: 3000, TC: 5000, TR: 8000, BT: 12000, SR: 15000 };

  // localiza a linha de cabeçalho que contém todos os nomes pedidos
  function findHeader(aoa, required, maxScan) {
    const req = required.map(norm);
    const lim = Math.min(aoa.length, maxScan || 40);
    for (let i = 0; i < lim; i++) {
      const row = (aoa[i] || []).map(norm);
      if (req.every(r => row.includes(r))) {
        const idx = {};
        row.forEach((h, j) => { if (h && !(h in idx)) idx[h] = j; });
        return { row: i, idx };
      }
    }
    return null;
  }
  const col = (h, name) => { const k = norm(name); return k in h.idx ? h.idx[k] : -1; };
  const get = (r, j) => (j >= 0 ? r[j] : null);

  // ---------- identificação dos arquivos ----------
  // wb = { nomeDaAba: aoa }
  function identify(wb) {
    const names = Object.keys(wb);
    for (const n of names) if (findHeader(wb[n], ['Viagem', 'Rota', 'FRETE TT'])) return 'base';
    for (const n of names) if (findHeader(wb[n], ['Viagem', 'Peso', 'Transportador', 'Documento'])) return 'prot';
    for (const n of names) if (findHeader(wb[n], ['Rota', 'Viagem TMS', 'Modal', 'Data carregamento'])) return 'prog';
    for (const n of names) if (findHeader(wb[n], ['ROTA', 'REGIAO', 'VEICULO', 'Valor'])) return 'tab';
    return '';
  }

  // ---------- BASE DE FRETE (fechamento) ----------
  const EXTRAS = [
    ['Ajudantes Extra', 'ajud'], ['Carro de Apoio', 'apoio'], ['Calculo KM ADIC', 'kmAdic'], ['ATRASO OP.', 'atraso'],
    ['DEVOLUÇÃO', 'devol'], ['REENTREGA', 'reent'], ['COLETAS', 'coletas'], ['DIARIA', 'diaria'], ['OUTROS', 'outros'],
    ['CROSS RJ', 'cross'], ['ESCOLTA', 'escolta']];
  const EXTRA_LABEL = { ajud: 'Ajudante extra', apoio: 'Carro de apoio', kmAdic: 'KM adicional', atraso: 'Atraso operacional', devol: 'Devolução', reent: 'Reentrega', coletas: 'Coleta', diaria: 'Diária', outros: 'Outros', cross: 'Cross RJ', escolta: 'Escolta' };

  function parseBase(wb) {
    let sheet = null, h = null;
    for (const n of Object.keys(wb)) { const x = findHeader(wb[n], ['Viagem', 'Rota', 'FRETE TT']); if (x) { sheet = wb[n]; h = x; break; } }
    if (!sheet) throw new Error('Base de frete: aba de fechamento não encontrada (colunas Viagem, Rota, FRETE TT).');
    const C = {
      v: col(h, 'Viagem'), d: col(h, 'Data da Viagem'), rota: col(h, 'Rota'), tipo: col(h, 'Tipo de Veiculo'), placa: col(h, 'Veiculo'),
      mun: col(h, 'Municipio'), uf: col(h, 'Estado'), peso: col(h, 'Peso'), vr: col(h, 'Valor rota'), tr: col(h, 'Transportadora'),
      pr: col(h, 'PESO ROTA'), reg: col(h, 'REGIÃO'), op: col(h, 'OPERAÇÃO'), modal: col(h, 'Modal'), fd: col(h, 'Frete Dist'), ft: col(h, 'FRETE TT'), obs: col(h, 'Observação'),
      km: col(h, 'KM')
    };
    const ex = EXTRAS.map(([name, key]) => [col(h, name), key]);
    const trips = new Map();
    for (let i = h.row + 1; i < sheet.length; i++) {
      const r = sheet[i]; if (!r) continue;
      const rawV = get(r, C.v);
      let v = num(rawV);
      if (!Number.isFinite(v)) { if (isBlank(rawV) || !(n0(get(r, C.ft)) || n0(get(r, C.peso)))) continue; v = String(rawV).trim(); }
      let t = trips.get(v);
      if (!t) {
        t = { v, d: day(get(r, C.d)), rota: rotaCode(get(r, C.rota)), tipo: norm(get(r, C.tipo)), placa: norm(get(r, C.placa)),
          transp: String(get(r, C.tr) || '').trim(), reg: norm(get(r, C.reg)), op: String(get(r, C.op) || '').trim(), modal: norm(get(r, C.modal)),
          peso: 0, pesoRota: 0, docs: 0, vr: NaN, fd: 0, ft: 0, km: 0, ex: {}, cid: {}, obs: '' };
        trips.set(v, t);
      }
      const p = n0(get(r, C.peso));
      if (!isBlank(get(r, C.mun)) || p) {
        t.docs++; t.peso += p;
        const k = norm(get(r, C.mun)) + '/' + norm(get(r, C.uf));
        t.cid[k] = (t.cid[k] || 0) + p;
      }
      const vr = num(get(r, C.vr)); if (Number.isFinite(vr)) t.vr = Number.isFinite(t.vr) ? Math.max(t.vr, vr) : vr;
      t.pesoRota += n0(get(r, C.pr));
      t.fd += n0(get(r, C.fd)); t.ft += n0(get(r, C.ft)); t.km += n0(get(r, C.km));
      for (const [j, key] of ex) { const x = n0(get(r, j)); if (x) t.ex[key] = (t.ex[key] || 0) + x; }
      const o = get(r, C.obs); if (!isBlank(o) && !t.obs) t.obs = String(o).trim();
      if (!t.reg) t.reg = norm(get(r, C.reg));
      if (!t.modal) t.modal = norm(get(r, C.modal));
    }
    // APOIO: prefixo → região; tipo de veículo → modal; modal → capacidade
    const apoio = { prefReg: {}, tipoModal: {}, cap: {} };
    const order = Object.keys(wb).sort((x, y) => (norm(y) === 'APOIO') - (norm(x) === 'APOIO'));
    for (const n of order) {
      if (wb[n] === sheet) continue;
      const a = findHeader(wb[n], ['ROTA', 'REGIAO', 'Tipo de Veiculo', 'Modal', 'PESO']);
      if (!a) continue;
      const A = { rota: col(a, 'ROTA'), reg: col(a, 'REGIAO'), tipo: col(a, 'Tipo de Veiculo'), modal: col(a, 'Modal'), peso: col(a, 'PESO') };
      for (let i = a.row + 1; i < wb[n].length; i++) {
        const r = wb[n][i] || [];
        const pr = norm(get(r, A.rota)), rg = norm(get(r, A.reg));
        if (pr && rg && !(pr in apoio.prefReg)) apoio.prefReg[pr] = rg;
        const tp = norm(get(r, A.tipo)), md = norm(get(r, A.modal)), pc = num(get(r, A.peso));
        if (tp && md) apoio.tipoModal[tp] = md;
        if (md && Number.isFinite(pc) && pc > 0) apoio.cap[md] = pc;
      }
      break;
    }
    return { trips: [...trips.values()], apoio };
  }

  // ---------- PROTHEUS (CT-e por viagem) ----------
  function parseProt(wb) {
    let sheet = null, h = null;
    for (const n of Object.keys(wb)) { const x = findHeader(wb[n], ['Viagem', 'Peso', 'Transportador', 'Documento']); if (x) { sheet = wb[n]; h = x; break; } }
    if (!sheet) throw new Error('Protheus: cabeçalho não encontrado.');
    const C = { v: col(h, 'Viagem'), d: col(h, 'Data da Viagem'), rota: col(h, 'Rota'), tipo: col(h, 'Tipo de Veiculo'), placa: col(h, 'Veiculo'),
      mun: col(h, 'Municipio'), uf: col(h, 'Estado'), peso: col(h, 'Peso'), rec: col(h, 'Valor CTe'), tr: col(h, 'Transportador') };
    const trips = new Map();
    for (let i = h.row + 1; i < sheet.length; i++) {
      const r = sheet[i]; if (!r) continue;
      const v = num(get(r, C.v)); if (!Number.isFinite(v) || v <= 0) continue;
      let t = trips.get(v);
      if (!t) { t = { v, d: day(get(r, C.d)), rota: rotaCode(get(r, C.rota)), tipo: norm(get(r, C.tipo)), placa: norm(get(r, C.placa)), transp: String(get(r, C.tr) || '').trim(), peso: 0, docs: 0, rec: 0, cid: {} }; trips.set(v, t); }
      const p = n0(get(r, C.peso));
      t.peso += p; t.docs++; t.rec += n0(get(r, C.rec));
      const k = norm(get(r, C.mun)) + '/' + norm(get(r, C.uf));
      t.cid[k] = (t.cid[k] || 0) + p;
      if (!t.transp) t.transp = String(get(r, C.tr) || '').trim();
    }
    return { trips: [...trips.values()] };
  }

  // ---------- PROGRAMAÇÃO ----------
  function parseProg(wb) {
    let sheet = null, h = null;
    for (const n of Object.keys(wb)) { const x = findHeader(wb[n], ['Rota', 'Viagem TMS', 'Modal', 'Data carregamento']); if (x) { sheet = wb[n]; h = x; break; } }
    if (!sheet) throw new Error('Programação: cabeçalho não encontrado.');
    const C = { rota: col(h, 'Rota'), v: col(h, 'Viagem TMS'), d: col(h, 'Data carregamento'), modal: col(h, 'Modal'), tr: col(h, 'Transportadora Distribuição'),
      placa: col(h, 'Placa'), mot: col(h, 'Motorista'), vol: col(h, 'Volume'), cid: col(h, 'Cidade'), uf: col(h, 'UF'), loja: col(h, 'Loja') };
    const trips = new Map(); const semViagem = [];
    for (let i = h.row + 1; i < sheet.length; i++) {
      const r = sheet[i]; if (!r) continue;
      const rota = rotaCode(get(r, C.rota)); if (!rota) continue;
      const v = num(get(r, C.v));
      const key = Number.isFinite(v) ? v : ('S:' + rota + '|' + day(get(r, C.d)) + '|' + norm(get(r, C.placa)));
      let t = trips.get(key);
      if (!t) {
        t = { v: Number.isFinite(v) ? v : null, d: day(get(r, C.d)), rota, modal: norm(get(r, C.modal)), transp: String(get(r, C.tr) || '').trim(),
          placa: norm(get(r, C.placa)), mot: String(get(r, C.mot) || '').trim(), vol: 0, lojas: 0, cid: {} };
        trips.set(key, t); if (!Number.isFinite(v)) semViagem.push(t);
      }
      const vol = n0(get(r, C.vol)); t.vol += vol; t.lojas++;
      const k = norm(get(r, C.cid)) + '/' + norm(get(r, C.uf)); t.cid[k] = (t.cid[k] || 0) + vol;
    }
    return { trips: [...trips.values()] };
  }

  // ---------- TABELA DE FRETE ----------
  function moneyInText(s) {
    // valores citados nas observações (ex.: "Quando LOFIEGO 11000", "(R$ 2200,00 ...)", "(9.960,00)")
    const out = [];
    const re = /(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{3,6}(?:,\d{1,2})?)/g;
    let m; const txt = String(s || '');
    while ((m = re.exec(txt))) {
      const before = txt.slice(Math.max(0, m.index - 8), m.index);
      if (/km|\(\s*\+\s*\)\s*km/i.test(before) && !/R\$/.test(before)) continue;
      const after = txt.slice(m.index + m[0].length, m.index + m[0].length + 4);
      if (/^\s*km/i.test(after)) continue;
      const v = num(m[1]); if (v >= 300) out.push(v);
    }
    return out;
  }

  function parseTab(wb) {
    const res = { rotas: {}, grade: {}, franquia: {}, var: {}, prefRule: {}, modalRule: {} };
    const tabName = Object.keys(wb).find(n => norm(n) === 'TABELA') || Object.keys(wb).find(n => findHeader(wb[n], ['ROTA', 'REGIAO', 'VEICULO', 'Valor']));
    if (!tabName) throw new Error('Tabela de frete: aba "Tabela" não encontrada.');
    const S = wb[tabName];
    const h = findHeader(S, ['ROTA', 'REGIAO', 'VEICULO', 'Valor']);
    const C = { rota: col(h, 'ROTA'), reg: col(h, 'REGIAO'), vei: col(h, 'VEICULO'), km: col(h, 'KM'), val: col(h, 'Valor'), obs: col(h, 'Obs:') };
    for (let i = h.row + 1; i < S.length; i++) {
      const r = S[i] || []; const code = rotaCode(get(r, C.rota)); if (!/^[A-Z]{2,4}[A-Z]{0,2}\d/.test(code)) continue;
      const val = num(get(r, C.val)); const obs = String(get(r, C.obs) || '').trim();
      if (res.rotas[code] && Number.isFinite(res.rotas[code].valor)) continue;
      res.rotas[code] = { rota: code, reg: norm(get(r, C.reg)), veic: norm(get(r, C.vei)), km: num(get(r, C.km)), valor: val, obs, alt: moneyInText(obs) };
    }
    // grade R$/km por região × modal e franquias, procurados em toda a aba
    for (let i = 0; i < S.length; i++) {
      const r = S[i] || [];
      for (let j = 0; j < r.length; j++) {
        if (norm(r[j]) === 'FIORINO' && norm(r[j + 1]) === 'HR' && norm(r[j + 2]) === 'VC') {
          const mods = []; for (let k = j; k < r.length && norm(r[k]); k++) mods.push(norm(r[k]));
          for (let y = i + 1; y < Math.min(S.length, i + 15); y++) {
            const rr = S[y] || []; const reg = norm(rr[j - 1]); if (!reg) break;
            mods.forEach((m, k) => { const v = num(rr[j + k]); if (Number.isFinite(v) && v < 100) (res.grade[reg] = res.grade[reg] || {})[m] = v; });
          }
        }
        if (norm(r[j]) === 'REGIAO' && norm(r[j + 1]) === 'VEICULO' && norm(r[j + 2]) === 'FRANQUIA') {
          for (let y = i + 1; y < Math.min(S.length, i + 10); y++) {
            const rr = S[y] || []; const m = norm(rr[j + 1]); if (!m) continue;
            const base = num(rr[j + 3]), adj = num(rr[j + 5]), km = num(rr[j + 4]);
            const f = res.franquia[m] = res.franquia[m] || { vals: [], kmAdic: NaN, ref: NaN };
            // coluna ao lado = valor reajustado (+3%); só vale se for de fato um reajuste do valor base
            const isAdj = Number.isFinite(adj) && Number.isFinite(base) && adj >= base && adj <= base * 1.2;
            if (isAdj) { f.ref = adj; f.vals.push(adj); }
            if (Number.isFinite(base)) { f.vals.push(base); if (!Number.isFinite(f.ref)) f.ref = base; }
            if (Number.isFinite(km)) f.kmAdic = km;
          }
        }
      }
    }
    // outras abas: Variáveis e tabelas de transportadoras (franquias)
    for (const n of Object.keys(wb)) {
      if (n === tabName) continue;
      const A = wb[n];
      const fh = findHeader(A, ['REGIAO', 'VEICULO', 'Franquia']);
      if (fh) {
        for (let i = fh.row + 1; i < A.length; i++) {
          const r = A[i] || []; const m = norm(r[1]); if (!MODAIS.includes(m) || !norm(r[2])) continue;
          const v = num(r[3]); if (!Number.isFinite(v)) continue;
          const f = res.franquia[m] = res.franquia[m] || { vals: [], kmAdic: num(r[4]), ref: v };
          if (!f.vals.includes(v)) f.vals.push(v);
        }
        continue;
      }
      for (let i = 0; i < A.length; i++) {
        const r = A[i] || []; const first = rotaCode(r[0]);
        const m1 = norm(r[0]).match(/^ROTAS MODAL (.+)$/);
        if (m1) {
          const v = (r.slice(1).map(num).find(Number.isFinite));
          if (Number.isFinite(v)) {
            const key = m1[1].replace(/ SPOT$/, '');
            if (MODAIS.includes(key)) (res.modalRule[key] = res.modalRule[key] || []).push(v);
            else (res.prefRule[key] = res.prefRule[key] || []).push(v);
          }
          continue;
        }
        if (/^[A-Z]{4}\d{3}/.test(first)) {
          const vals = r.slice(3).map(num).filter(v => Number.isFinite(v) && v >= 300);
          if (vals.length) { const o = res.var[first] = res.var[first] || []; vals.forEach(v => { if (!o.includes(v)) o.push(v); }); }
        }
      }
    }
    return res;
  }

  // ---------- AUDITORIA ----------
  function audit(data, opts) {
    opts = opts || {};
    const tol = opts.tol != null ? opts.tol : 0.01;           // 1% de tolerância na comparação com a tabela
    const tolPeso = opts.tolPeso != null ? opts.tolPeso : 0.02;
    const base = data.base, tab = data.tab, prot = data.prot, prog = data.prog;
    const apoio = (base && base.apoio) || { prefReg: {}, tipoModal: {}, cap: {} };
    const cap = Object.assign({}, CAP_PADRAO, apoio.cap, opts.cap || {});
    const tipoModal = Object.assign({}, TIPO_MODAL, apoio.tipoModal);
    const protBy = new Map((prot ? prot.trips : []).map(t => [t.v, t]));
    const progBy = new Map((prog ? prog.trips : []).filter(t => t.v != null).map(t => [t.v, t]));
    const baseBy = new Map((base ? base.trips : []).map(t => [t.v, t]));

    function referencia(t) {
      if (!tab) return { src: 'Sem tabela carregada', ref: NaN, alts: [] };
      const code = t.rota, b = rotaBase(code), mod = t.modal || modalFromCode(code);
      const alts = [];
      const pref = code.slice(0, 4);
      const spnt = t.regiao === 'SP' || t.regiao === 'NT' || !t.regiao;
      if (tab.prefRule[pref]) alts.push(...tab.prefRule[pref]);
      if (spnt && tab.modalRule[mod]) alts.push(...tab.modalRule[mod]);
      const vr = tab.var[code] || tab.var[b];
      if (vr) alts.push(...vr);
      const tr = tab.rotas[code] || tab.rotas[b];
      if (tr && Number.isFinite(tr.valor)) return { src: 'Tabela da rota', ref: tr.valor, alts: alts.concat(tr.alt), obs: tr.obs, km: tr.km, veicTab: tr.veic };
      if (vr) return { src: 'Variáveis', ref: vr[0], alts: alts.slice(1), obs: tr ? tr.obs : '' };
      const f = tab.franquia[mod];
      if (f && Number.isFinite(f.ref) && spnt) return { src: 'Franquia 200 km', ref: f.ref, alts: alts.concat(f.vals), kmAdic: f.kmAdic };
      if (alts.length) return { src: 'Regra por modal/prefixo', ref: alts[0], alts };
      return { src: 'Sem referência', ref: NaN, alts: [] };
    }

    const trips = [];
    for (const b of (base ? base.trips : [])) {
      const p = protBy.get(b.v), g = progBy.get(b.v);
      const modal = b.modal || tipoModal[b.tipo] || modalFromCode(b.rota);
      const pref = b.rota.slice(0, 2);
      const regB = /^#|^N\/?A$|^-$/.test(b.reg || '') ? '' : b.reg;
      const regiao = regB || apoio.prefReg[pref] || '';
      const t = Object.assign({}, b, { modal, regiao, generic: GENERIC.test(b.rota) });
      t.extras = Math.max(0, +(b.ft - b.fd).toFixed(2));
      // frete de distribuição (valores de tabela: frete da rota + KM adicional) x não distribuição (anomalias)
      const ndCat = {};
      const pesoNotas = Object.values(b.cid || {}).reduce((a, v) => a + (v > 0 ? v : 0), 0);
      t.semViagem = !(pesoNotas > 0) && b.ft > 0;   // valor pago sem viagem/nota atrelada
      if (t.semViagem) {
        t.dist = 0;
        ndCat['Pago sem viagem atrelada'] = b.ft;
      } else if (t.generic) {
        t.dist = 0;
        if (b.ft) ndCat[genericCat(b.rota)] = b.ft;
      } else {
        t.dist = b.fd + ((b.ex && b.ex.kmAdic) || 0);
        for (const k in (b.ex || {})) if (k !== 'kmAdic' && b.ex[k]) ndCat[EXTRA_LABEL[k] || k] = (ndCat[EXTRA_LABEL[k] || k] || 0) + b.ex[k];
      }
      t.naoDist = +(b.ft - t.dist).toFixed(2);
      const somaCat = Object.values(ndCat).reduce((a, v) => a + v, 0);
      if (t.naoDist - somaCat > 0.5) ndCat['Lançamento avulso'] = (ndCat['Lançamento avulso'] || 0) + (t.naoDist - somaCat);
      t.ndCat = ndCat;
      t.tipoFrete = t.dist > 0 && t.naoDist > 0.5 ? 'Distribuição + adicionais' : t.dist > 0 ? 'Distribuição' : b.ft > 0 ? 'Não distribuição' : 'Sem valor';
      t.capacidade = cap[modal] || NaN;
      t.pesoProt = p ? p.peso : NaN;
      t.ocup = t.capacidade && t.peso ? t.peso / t.capacidade : NaN;
      t.rkg = t.peso > 0 ? t.ft / t.peso : NaN;
      t.rkgDist = t.peso > 0 ? t.fd / t.peso : NaN;
      t.rec = p ? p.rec : NaN;
      t.prog = g ? { modal: g.modal, transp: g.transp, rota: g.rota, placa: g.placa, d: g.d } : null;
      const R = referencia(t);
      t.refSrc = R.src; t.ref = R.ref; t.refObs = R.obs || ''; t.refKm = R.km;
      // comparação do frete de distribuição com o valor de referência
      const accepted = [R.ref].concat(R.alts || []).filter(Number.isFinite);
      t.status = 'sem-ref'; t.diff = 0; t.refUsada = NaN;
      if (b.fd <= 0 && b.ft > 0) t.status = 'so-adicionais';
      else if (b.ft <= 0) t.status = 'sem-valor';
      else if (accepted.length) {
        let best = accepted[0];
        for (const a of accepted) if (Math.abs(b.fd - a) < Math.abs(b.fd - best)) best = a;
        t.refUsada = best;
        const d = b.fd - best;
        if (Math.abs(d) <= Math.max(1, best * tol)) t.status = best === R.ref ? 'ok' : 'ok-alt';
        else { t.status = d > 0 ? 'acima' : 'abaixo'; t.diff = +d.toFixed(2); }
      }
      // alertas
      const fl = [];
      if (t.status === 'acima') fl.push('Acima da tabela');
      if (t.status === 'abaixo') fl.push('Abaixo da tabela');
      if (Number.isFinite(t.ocup) && t.ocup > (opts.ocupMax || 1.1)) fl.push('Ocupação acima da capacidade');
      if (Number.isFinite(t.ocup) && t.ocup < (opts.ocupMin || 0.5) && b.fd > 0) fl.push('Baixa ocupação');
      if (b.ft > 0 && !(t.peso > 0) && !t.generic && t.fd > 0) fl.push('Frete pago sem peso');
      const cm = modalFromCode(b.rota);
      if (cm && modal && cm !== modal && !(cm === 'SR' && modal === 'SR')) fl.push('Modal pago ≠ código da rota');
      if (g && g.modal && modal && g.modal !== modal && MODAIS.includes(g.modal)) fl.push('Modal pago ≠ programado');
      if (b.pesoRota > 0 && Math.abs(b.pesoRota - b.peso) > Math.max(5, b.peso * tolPeso)) fl.push('Peso rota ≠ soma das notas');
      if (p && Math.abs(p.peso - b.peso) > Math.max(5, b.peso * tolPeso)) fl.push('Peso ≠ Protheus');
      if (prot && !p && b.ft > 0) fl.push('Sem CT-e no Protheus');
      // fora da auditoria: rotas quebradas (-A, -B…) para carros menores e crossdocking (Cariocarga)
      t.quebrada = /-[A-Z0-9]{1,3}$/.test(b.rota);
      t.cross = CROSSDOCK.some(re => re.test(b.transp || ''));
      t.foraAud = t.quebrada ? 'Rota quebrada para carro menor' : t.cross ? 'Crossdocking (Cariocarga)' : '';
      if (t.foraAud) { t.statusOrig = t.status; t.diffOrig = t.diff; t.status = 'fora'; t.diff = 0; t.flagsOrig = fl.slice(); fl.length = 0; }
      t.flags = fl;
      t.cid = b.cid;
      trips.push(t);
    }

    // duplicidades: mesmo código de rota na mesma data com mais de uma viagem
    function dupGroups(list, valueOf) {
      const g = new Map();
      for (const t of list) { if (!t.rota || !t.d) continue; const k = t.rota + '|' + t.d; if (!g.has(k)) g.set(k, []); g.get(k).push(t); }
      const out = [];
      for (const [k, arr] of g) if (arr.length > 1) {
        const [rota, d] = k.split('|');
        out.push({ rota, d, n: arr.length, generic: GENERIC.test(rota), itens: arr.map(valueOf) });
      }
      return out.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : a.rota < b.rota ? -1 : 1);
    }
    const dupPago = dupGroups(trips.filter(t => !t.foraAud), t => ({ v: t.v, transp: t.transp, placa: t.placa, modal: t.modal, peso: t.peso, fd: t.fd, ft: t.ft, extras: t.extras }));
    dupPago.forEach(g => {
      const comFrete = g.itens.filter(i => i.fd > 0).length;
      g.tipo = comFrete >= 2 ? 'frete-duplo' : 'complementar';
      g.valor = g.itens.reduce((s, i) => s + i.ft, 0);
      g.excesso = comFrete >= 2 ? g.itens.filter(i => i.fd > 0).sort((a, b) => b.fd - a.fd).slice(1).reduce((s, i) => s + i.fd, 0) : 0;
      g.placas = new Set(g.itens.map(i => i.placa)).size;
    });
    const dupProg = dupGroups((prog ? prog.trips : []).filter(t => !/-[A-Z0-9]{1,3}$/.test(t.rota) && !CROSSDOCK.some(re => re.test(t.transp || ''))), t => ({ v: t.v, transp: t.transp, placa: t.placa, modal: t.modal, vol: t.vol, pago: baseBy.has(t.v) ? baseBy.get(t.v).ft : null }));
    dupProg.forEach(g => { g.pagas = g.itens.filter(i => i.pago > 0).length; g.placas = new Set(g.itens.map(i => i.placa)).size; });

    // conciliação entre fontes
    const semFechamento = (prot ? prot.trips : []).filter(t => !baseBy.has(t.v)).map(t => ({ v: t.v, d: t.d, rota: t.rota, transp: t.transp, peso: t.peso, docs: t.docs, prog: progBy.has(t.v) }));
    const progSemFech = (prog ? prog.trips : []).filter(t => t.v != null && !baseBy.has(t.v) && !protBy.has(t.v)).map(t => ({ v: t.v, d: t.d, rota: t.rota, transp: t.transp, modal: t.modal, vol: t.vol }));
    const pagoSemSistema = trips.filter(t => !t.foraAud && (prot && !protBy.has(t.v)) && (prog && !progBy.has(t.v))).map(t => ({ v: t.v, d: t.d, rota: t.rota, transp: t.transp, ft: t.ft, tipo: t.tipo }));

    return { trips, dupPago, dupProg, semFechamento, progSemFech, pagoSemSistema, cap, grade: tab ? tab.grade : {}, franquia: tab ? tab.franquia : {}, extraLabel: EXTRA_LABEL,
      fontes: { base: !!base, prot: !!prot, prog: !!prog, tab: !!tab } };
  }

  const api = { genericCat, norm, num, day, identify, parseBase, parseProt, parseProg, parseTab, audit, modalFromCode, rotaCode, GENERIC, EXTRA_LABEL, CAP_PADRAO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FreteEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
