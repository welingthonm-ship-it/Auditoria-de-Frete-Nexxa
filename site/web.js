// Versão web: login (mesmos usuários da Torre de Controle) e dados mensais no Supabase.
// Só é ativada quando site/config.js define NX_CONFIG.supabase; no Claude, o portal segue lendo os arquivos do artifact.
(function () {
  'use strict';
  const CFG = window.NX_CONFIG && window.NX_CONFIG.supabase;
  if (!CFG || !CFG.url || !CFG.anonKey) return;
  let client = null, sessao = null, acesso = null;

  const carregaLib = () => new Promise((ok, no) => {
    if (window.supabase && window.supabase.createClient) return ok();
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.50.0/dist/umd/supabase.min.js';
    s.onload = ok; s.onerror = () => no(new Error('Não foi possível carregar a biblioteca do Supabase.'));
    document.head.appendChild(s);
  });

  function telaLogin(aviso) {
    return new Promise((ok) => {
      const ov = document.createElement('div');
      ov.className = 'nx-login';
      ov.innerHTML = '<form class="nx-login-box" autocomplete="on">' +
        '<img alt="Nexxa" src="nexxa-logo.png"><h1>Auditoria de Fretes</h1><p class="nx-login-sub">Entre com o mesmo usuário da Torre de Controle.</p>' +
        '<label>Usuário<input name="u" autocomplete="username" required></label>' +
        '<label>Senha<input name="s" type="password" autocomplete="current-password" required></label>' +
        '<p class="nx-login-msg" role="alert"></p><button type="submit">Entrar</button></form>';
      document.body.appendChild(ov);
      const f = ov.querySelector('form'), m = ov.querySelector('.nx-login-msg');
      if (aviso) m.textContent = aviso;
      f.u.focus();
      f.onsubmit = async (e) => {
        e.preventDefault(); m.textContent = 'Entrando…';
        const u = f.u.value.trim().toLowerCase();
        const email = u.includes('@') ? u : u + '@' + CFG.dominio;
        const {error} = await client.auth.signInWithPassword({email, password: f.s.value});
        if (error) { m.textContent = 'Usuário ou senha incorretos.'; return; }
        ov.remove(); ok();
      };
    });
  }

  async function iniciar() {
    await carregaLib();
    client = window.supabase.createClient(CFG.url, CFG.anonKey, {auth: {persistSession: true}});
    let aviso = '';
    for (;;) {
      ({data: {session: sessao}} = await client.auth.getSession());
      if (!sessao) { await telaLogin(aviso); continue; }
      const [a, v] = await Promise.all([
        client.from('acessos').select('usuario,perfil,editor').eq('user_id', sessao.user.id).maybeSingle(),
        client.rpc('frete_pode_ver')
      ]);
      if (!a.error && a.data && v.data === true) {
        const ed = await client.rpc('frete_pode_editar');
        acesso = Object.assign({}, a.data, {podeCarregar: ed.data === true});
        return acesso;
      }
      aviso = a.error || v.error ? 'Não consegui conferir o acesso. Tente de novo.' : 'Seu usuário não tem acesso à Auditoria de Fretes (só Administrador e Fechamento de Frete).';
      await client.auth.signOut();
    }
  }

  window.NX_WEB = {
    iniciar,
    get acesso() { return acesso; },
    async meses() {
      const {data, error} = await client.from('frete_meses').select('mes,arquivos,atualizado_em').order('mes', {ascending: false});
      if (error) throw error;
      return data || [];
    },
    async carregar(mes) {
      const {data, error} = await client.from('frete_meses').select('dados').eq('mes', mes).maybeSingle();
      if (error) throw error;
      return data ? data.dados : null;
    },
    async salvar(mes, dados) {
      const {error} = await client.from('frete_meses').upsert({mes, dados, arquivos: dados.files || null, atualizado_em: new Date().toISOString()});
      if (error) throw error;
    },
    async justificativas(mes) {
      const out = {}; let de = 0;
      for (;;) {
        const {data, error} = await client.from('frete_justificativas').select('chave,status,texto,por_nome,atualizado_em').eq('mes', mes).range(de, de + 999);
        if (error) throw error;
        (data || []).forEach(r => { out[r.chave] = {status: r.status, texto: r.texto || '', por: r.por_nome || '', em: r.atualizado_em}; });
        if (!data || data.length < 1000) break; de += 1000;
      }
      return out;
    },
    async salvarJust(mes, chave, j) {
      const {error} = await client.from('frete_justificativas').upsert({mes, chave, tipo: j.tipo || null, status: j.status, texto: j.texto || null, valor: Number.isFinite(j.valor) ? j.valor : null, por_nome: (acesso && acesso.usuario) || '', atualizado_em: new Date().toISOString()});
      if (error) throw error;
    },
    async sair() { try { await client.auth.signOut(); } finally { location.reload(); } }
  };
})();
