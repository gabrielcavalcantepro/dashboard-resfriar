// =====================================================
// INSTAGRAM — integração com a Graph API
// =====================================================

const IG_BASE = 'https://graph.facebook.com/v21.0';

// Utilitário: fetch + parse, retorna { erro, data }
async function igFetch(url) {
  try {
    const resp = await fetch(url);
    const json = await resp.json();
    if (json.error) {
      console.warn(`Instagram API [${json.error.code}]:`, json.error.message);
      return { erro: json.error, data: [] };
    }
    // Preservar o objeto inteiro (não só json.data) para acessar total_value
    return { erro: null, data: json.data || [] };
  } catch (err) {
    console.warn('Instagram fetch falhou:', err.message);
    return { erro: { code: 0, message: err.message }, data: [] };
  }
}

// Extrair valor de uma métrica no formato { total_value: { value: N } }
function extrairValor(dataset, metrica) {
  const item = dataset.find(d => d.name === metrica);
  return item?.total_value?.value ?? 0;
}

// Atualizar foto de perfil nos dois avatares (login + header)
function atualizarFotoPerfil(url) {
  if (!url) return;
  [
    { imgId: 'login-avatar-img',  letraEl: document.querySelector('#login-avatar  .avatar-letra') },
    { imgId: 'header-avatar-img', letraEl: document.querySelector('#header-avatar .avatar-letra') },
  ].forEach(({ imgId, letraEl }) => {
    const img = document.getElementById(imgId);
    if (!img) return;
    img.onload  = () => { img.style.display = 'block'; if (letraEl) letraEl.style.display = 'none'; };
    img.onerror = () => { img.style.display = 'none';  if (letraEl) letraEl.style.display = 'block'; };
    img.src = url;
  });
}

// Buscar apenas a foto — chamado antecipadamente, antes do login
async function carregarFotoPerfil() {
  try {
    const params = new URLSearchParams({
      fields: 'profile_picture_url',
      access_token: CONFIG.META_TOKEN,
    });
    const resp = await fetch(`${IG_BASE}/${CONFIG.INSTAGRAM_ID}?${params}`);
    const json = await resp.json();
    if (json.profile_picture_url) atualizarFotoPerfil(json.profile_picture_url);
  } catch (err) {
    console.warn('Foto de perfil indisponível:', err.message);
  }
}

// 1. Perfil básico
async function fetchInstagramPerfil() {
  const params = new URLSearchParams({
    fields: 'followers_count,name,profile_picture_url',
    access_token: CONFIG.META_TOKEN,
  });
  const resp = await fetch(`${IG_BASE}/${CONFIG.INSTAGRAM_ID}?${params}`);
  const json = await resp.json();
  if (json.error) throw new Error(json.error.message);
  // Atualizar foto sempre que o perfil for buscado
  if (json.profile_picture_url) atualizarFotoPerfil(json.profile_picture_url);
  return json;
}

// 2. Alcance, visitas ao perfil e visualizações
async function fetchInsightsAlcance(since, until) {
  const params = new URLSearchParams({
    metric: 'reach,profile_views,views',
    period: 'day',
    metric_type: 'total_value',
    since,
    until,
    access_token: CONFIG.META_TOKEN,
  });
  return igFetch(`${IG_BASE}/${CONFIG.INSTAGRAM_ID}/insights?${params}`);
}

// 2b. Alcance diário para o gráfico — sem metric_type=total_value
// (total_value retorna só o agregado; sem ele vêm os values[] por dia)
async function fetchInsightsAlcanceDiario(since, until) {
  // "views" não funciona sem metric_type=total_value — usar só "reach"
  const params = new URLSearchParams({
    metric: 'reach',
    period: 'day',
    since,
    until,
    access_token: CONFIG.META_TOKEN,
  });
  return igFetch(`${IG_BASE}/${CONFIG.INSTAGRAM_ID}/insights?${params}`);
}

// 3. Seguidores ganhos/perdidos — via API follows_and_unfollows
async function buscarFollowsAPI(since, until) {
  const params = new URLSearchParams({
    metric      : 'follows_and_unfollows',
    period      : 'day',
    metric_type : 'total_value',
    breakdown   : 'follow_type',
    since,
    until,
    access_token: CONFIG.META_TOKEN,
  });

  const resultado = await igFetch(
    `${IG_BASE}/${CONFIG.INSTAGRAM_ID}/insights?${params}`
  );

  if (resultado.erro || !resultado.data?.length) return null;

  const item       = resultado.data[0];
  const breakdowns = item?.total_value?.breakdowns?.[0]?.results || [];

  const follower    = breakdowns.find(r => r.dimension_values?.[0] === 'FOLLOWER');
  const nonFollower = breakdowns.find(r => r.dimension_values?.[0] === 'NON_FOLLOWER');

  const ganhos   = follower?.value    ?? 0;
  const perdidos = nonFollower?.value ?? 0;

  return { ganhos, perdidos };
}

// 4. Interações totais
async function fetchInsightsInteracoes(since, until) {
  const params = new URLSearchParams({
    metric: 'total_interactions',
    period: 'day',
    metric_type: 'total_value',
    since,
    until,
    access_token: CONFIG.META_TOKEN,
  });
  return igFetch(`${IG_BASE}/${CONFIG.INSTAGRAM_ID}/insights?${params}`);
}

// 5. Período anterior — para calcular variação percentual
// isPeriodoAnterior=true evita recursão infinita
async function fetchInstagramInsightsPeriodoAnterior(dataInicio, dataFim) {
  try {
    const inicio = new Date(dataInicio + 'T00:00:00');

    // fimAnterior = dia antes do início do período atual
    const fimAnterior = new Date(inicio);
    fimAnterior.setDate(fimAnterior.getDate() - 1);

    // diffDias = quantos dias tem o período atual (inclusive)
    const fim = new Date(dataFim + 'T00:00:00');
    const diffDias = Math.round((fim - inicio) / (1000 * 60 * 60 * 24)) + 1;

    // inicioAnterior = fimAnterior menos (diffDias - 1)
    const inicioAnterior = new Date(fimAnterior);
    inicioAnterior.setDate(inicioAnterior.getDate() - (diffDias - 1));

    const fmt = d => [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');

    console.log('Período anterior calculado:', {
      inicioAnterior: fmt(inicioAnterior),
      fimAnterior   : fmt(fimAnterior),
    });
    return await fetchInstagramInsights(fmt(inicioAnterior), fmt(fimAnterior), true);
  } catch {
    return null;
  }
}

// Calcular variação percentual entre atual e anterior
function calcVariacaoIG(atual, anterior) {
  if (anterior == null || anterior === 0 || isNaN(anterior)) return null;
  if (atual == null || atual === 0 || isNaN(atual)) return null;
  const pct = ((atual - anterior) / anterior) * 100;
  if (isNaN(pct) || !isFinite(pct)) return null;
  return {
    valor   : Math.abs(pct).toFixed(1),
    direcao : pct >= 0 ? 'up' : 'down',
  };
}

// Orquestrador principal
// isPeriodoAnterior=true desativa a busca recursiva do anterior
async function fetchInstagramInsights(dataInicio, dataFim, isPeriodoAnterior = false) {
  try {
    const dtInicio = new Date(dataInicio + 'T00:00:00');
    const dtFim    = new Date(dataFim   + 'T23:59:59');
    const diffDias = Math.ceil((dtFim - dtInicio) / (1000 * 60 * 60 * 24));

    const agora = new Date();
    const hojeStr = [
      agora.getFullYear(),
      String(agora.getMonth() + 1).padStart(2, '0'),
      String(agora.getDate()).padStart(2, '0'),
    ].join('-');
    const ehHoje = dataInicio === hojeStr && dataFim === hojeStr;

    if (ehHoje) {
      // Para "Hoje" a API não retorna insights do dia em curso.
      // Busca follows_and_unfollows de ontem como aproximação.
      const perfil = await fetchInstagramPerfil().catch(() => ({}));

      const ontemDate = new Date();
      ontemDate.setDate(ontemDate.getDate() - 1);
      ontemDate.setHours(0, 0, 0, 0);
      const sinceOntem = Math.floor(ontemDate.getTime() / 1000);
      ontemDate.setHours(23, 59, 59, 0);
      const untilOntem = Math.floor(ontemDate.getTime() / 1000);

      const follows = await buscarFollowsAPI(sinceOntem, untilOntem).catch(() => null);

      return processarInsightsInstagram(perfil, [], follows, [], false, [], 0, {});
    }

    let since = Math.floor(dtInicio.getTime() / 1000);
    let until;

    if (isPeriodoAnterior) {
      // Período anterior: usar dataFim real — já é um dia passado completo
      until = Math.floor(dtFim.getTime() / 1000);
    } else {
      // Período atual: until = ontem para não pedir dados do dia em curso
      const ontem = new Date();
      ontem.setDate(ontem.getDate() - 1);
      ontem.setHours(23, 59, 59, 0);
      until = Math.floor(ontem.getTime() / 1000);
    }

    // Proteção contra datas invertidas (ex: "Hoje" não detectado pelo ehHoje)
    if (since > until) {
      const ontemInicio = new Date();
      ontemInicio.setDate(ontemInicio.getDate() - 1);
      ontemInicio.setHours(0, 0, 0, 0);
      since = Math.floor(ontemInicio.getTime() / 1000);
    }

    if (diffDias > 31) {
      const perfil    = await fetchInstagramPerfil();
      const historico = await buscarHistorico('resfriar_metricas_instagram', dataInicio, dataFim);
      return processarHistoricoInstagram(perfil, historico);
    }

    const [perfilRes, alcanceRes, interacoesRes] = await Promise.allSettled([
      fetchInstagramPerfil(),
      fetchInsightsAlcance(since, until),
      fetchInsightsInteracoes(since, until),
    ]);

    const perfil     = perfilRes.status     === 'fulfilled' ? perfilRes.value     : {};
    const alcance    = alcanceRes.status    === 'fulfilled' ? alcanceRes.value    : { erro: null, data: [] };
    const interacoes = interacoesRes.status === 'fulfilled' ? interacoesRes.value : { erro: null, data: [] };

    const CODIGOS_BLOQUEIO = [10, 200];
    const semPermissao =
      CODIGOS_BLOQUEIO.includes(alcance.erro?.code) ||
      CODIGOS_BLOQUEIO.includes(interacoes.erro?.code);

    // Fase 2: follows, gráfico diário e período anterior — tudo em paralelo
    const [follows, alcanceDiarioRes, anterior] = await Promise.all([
      buscarFollowsAPI(since, until).catch(() => null),
      fetchInsightsAlcanceDiario(since, until).catch(() => ({ data: [] })),
      isPeriodoAnterior ? Promise.resolve(null)
        : fetchInstagramInsightsPeriodoAnterior(dataInicio, dataFim).catch(() => null),
    ]);

    // Fase 3: processar com todos os dados disponíveis
    return processarInsightsInstagram(
      perfil, alcance.data, follows, interacoes.data, semPermissao,
      alcanceDiarioRes.data, diffDias, anterior
    );
  } catch (err) {
    console.error('Erro ao buscar Instagram Insights:', err);
    throw err;
  }
}

// follows: { ganhos: number, perdidos: number } | null
// null = histórico insuficiente → cards exibem "Acumulando..."
function processarInsightsInstagram(
  perfil, alcanceData, follows, interacoesData,
  insightsIndisponiveis = false, alcanceDiarioData = [], diffDias = 0, anterior = null
) {
  const seguidoresGanhos   = follows?.ganhos   ?? null;
  const seguidoresPerdidos = follows?.perdidos  ?? null;

  const views         = extrairValor(alcanceData,    'views');
  const reach         = extrairValor(alcanceData,    'reach');
  const profile_views = extrairValor(alcanceData,    'profile_views');
  const interactions  = extrairValor(interacoesData, 'total_interactions');

  // Séries diárias para o gráfico — usa alcanceDiarioData (sem metric_type=total_value)
  const reachEntry = alcanceDiarioData.find(d => d.name === 'reach');
  const diarios = (reachEntry?.values || []).map(v => ({
    data : v.end_time?.split('T')[0] || '',
    reach: Number(v.value) || 0,
    views: 0,
  }));

  // Variações percentuais vs período anterior
  // Só calcula se o anterior tiver pelo menos uma métrica com valor real
  const anteriorTemDados = anterior && (
    anterior.views > 0 || anterior.reach > 0 ||
    anterior.interactions > 0 || anterior.profile_views > 0
  );
  const saldoAtual    = (seguidoresGanhos    || 0) - (seguidoresPerdidos    || 0);
  const saldoAnterior = (anterior?.seguidoresGanhos || 0) - (anterior?.seguidoresPerdidos || 0);

  const variacoes = anteriorTemDados ? {
    views        : calcVariacaoIG(views,               anterior.views),
    reach        : calcVariacaoIG(reach,               anterior.reach),
    profile_views: calcVariacaoIG(profile_views,       anterior.profile_views),
    interactions : calcVariacaoIG(interactions,        anterior.interactions),
    followers    : calcVariacaoIG(perfil.followers_count, anterior.followers_count),
    ganhos       : calcVariacaoIG(seguidoresGanhos,    anterior.seguidoresGanhos),
    perdidos     : calcVariacaoIG(seguidoresPerdidos,  anterior.seguidoresPerdidos),
    saldo        : calcVariacaoIG(saldoAtual,          saldoAnterior),
  } : {};

  return {
    followers_count  : perfil.followers_count || 0,
    views,
    reach,
    profile_views,
    interactions,
    seguidoresGanhos,
    seguidoresPerdidos,
    saldo            : (follows?.ganhos ?? 0) - (follows?.perdidos ?? 0),
    diarios,
    mostrarGrafico   : diffDias >= 7 && diarios.length > 0,
    insightsIndisponiveis,
    variacoes,
  };
}

function processarHistoricoInstagram(perfil, historico) {
  const soma = (campo) => historico.reduce((acc, r) => acc + (r[campo] || 0), 0);
  return {
    followers_count   : perfil.followers_count || 0,
    views             : soma('visualizacoes'),
    reach             : soma('reach') || 0,
    profile_views     : soma('visitas_perfil'),
    interactions      : soma('interacoes'),
    seguidoresGanhos  : soma('seguidores_novos'),
    seguidoresPerdidos: soma('seguidores_perdidos'),
    diarios: historico.map(r => ({
      data : r.data,
      reach: r.reach || 0,
      views: r.visualizacoes || 0,
    })),
    mostrarGrafico       : historico.length >= 7,
    insightsIndisponiveis: false,
  };
}

// Renderizar aba de Instagram
async function renderizarInstagram(dados) {
  const container = document.getElementById('aba-instagram');

  if (!dados) {
    container.innerHTML = renderErro('Não foi possível carregar dados do Instagram.', 'inicializarDashboard');
    return;
  }

  const sem = dados.insightsIndisponiveis;
  const vi  = (v) => sem ? '—' : formatNum(v);

  // HTML do estado "Acumulando..." — ícone de relógio + tooltip explicativo
  const TOOLTIP_ACUM = 'Os dados de variação de seguidores ficam disponíveis após alguns dias de uso do dashboard';
  const valorAcumulando = `
    <span class="acumulando-valor" title="${TOOLTIP_ACUM}">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
           fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="10"></circle>
        <polyline points="12 6 12 12 16 14"></polyline>
      </svg>
      Acumulando...
    </span>`;

  const cards = [
    {
      label: 'Seguidores Ganhos',
      valor: sem ? '—'
           : dados.seguidoresGanhos === null ? valorAcumulando
           : `+${formatNum(dados.seguidoresGanhos)}`,
      icon: iconeSetaCima(),
      corValor: (sem || dados.seguidoresGanhos === null) ? '' : 'verde',
      variacao: dados.variacoes?.ganhos ?? null,
    },
    {
      label: 'Seguidores Perdidos',
      valor: sem ? '—'
           : dados.seguidoresPerdidos === null ? valorAcumulando
           : `-${formatNum(dados.seguidoresPerdidos)}`,
      icon: iconeSetaBaixo(),
      corValor: (!sem && dados.seguidoresPerdidos !== null && dados.seguidoresPerdidos > 0) ? 'vermelho' : '',
      variacao: dados.variacoes?.perdidos ?? null,
      inversao: true,
    },
    {
      label: 'Saldo de Seguidores',
      valor: sem ? '—'
           : dados.seguidoresGanhos === null || dados.seguidoresPerdidos === null
             ? valorAcumulando
             : (() => {
                 const saldo = (dados.seguidoresGanhos || 0) - (dados.seguidoresPerdidos || 0);
                 return saldo >= 0
                   ? `+${formatNum(saldo)}`
                   : `-${formatNum(Math.abs(saldo))}`;
               })(),
      icon: iconeSeguidores(),
      corValor: (() => {
        if (sem || dados.seguidoresGanhos === null) return '';
        const saldo = (dados.seguidoresGanhos || 0) - (dados.seguidoresPerdidos || 0);
        return saldo > 0 ? 'verde' : saldo < 0 ? 'vermelho' : '';
      })(),
      variacao: dados.variacoes?.saldo ?? null,
    },
    {
      label: 'Visualizações / Impressões',
      valor: vi(dados.views),
      icon: iconeOlho(),
      variacao: dados.variacoes?.views ?? null,
    },
    {
      label: 'Alcance',
      valor: vi(dados.reach),
      icon: iconeAlcance(),
      variacao: dados.variacoes?.reach ?? null,
    },
    {
      label: 'Visitas ao Perfil',
      valor: vi(dados.profile_views),
      icon: iconeVisita(),
      variacao: dados.variacoes?.profile_views ?? null,
    },
    {
      label: 'Interações',
      valor: vi(dados.interactions),
      icon: iconeChat(),
      variacao: dados.variacoes?.interactions ?? null,
    },
  ];

  const avisoHTML = sem
    ? `<div class="aviso-permissao">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
             fill="none" stroke="currentColor" stroke-width="2"
             stroke-linecap="round" stroke-linejoin="round">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
          <line x1="12" y1="9" x2="12" y2="13"></line>
          <line x1="12" y1="17" x2="12.01" y2="17"></line>
        </svg>
        Insights indisponíveis — permissão necessária no Meta Business Suite
       </div>`
    : '';

  container.innerHTML = `
    <div class="secao-titulo">
      <h2>Instagram</h2>
      <span class="secao-sub">Métricas do perfil no período</span>
      <span class="ig-seg-inline">
        · <strong>${formatNum(dados.followers_count)}</strong> seguidores
        ${dados.variacoes?.followers && dados.variacoes.followers.valor !== '0.0'
          ? `<span class="variacao-inline ${dados.variacoes.followers.direcao === 'up' ? 'var-positiva' : 'var-negativa'}">
              ${dados.variacoes.followers.direcao === 'up' ? '↑' : '↓'}${dados.variacoes.followers.valor}%
             </span>`
          : ''}
      </span>
    </div>
    ${avisoHTML}
    <div class="grid-cards">
      ${cards.map(c => renderCard(c)).join('')}
    </div>
    ${!sem && dados.mostrarGrafico ? `
    <div class="grafico-wrapper">
      <h3>Alcance e Visualizações Diários</h3>
      <canvas id="grafico-instagram-diario"></canvas>
    </div>` : ''}
  `;

  if (!sem && dados.mostrarGrafico) {
    renderizarGraficoInstagramDiario(dados.diarios);
  }
}

