// =====================================================
// DASHBOARD — orquestrador principal
// =====================================================

// Estado global do período
let periodoAtual = '7d';
let dataInicioCustom = null;
let dataFimCustom = null;

// Último resultado Meta Ads — compartilhado para recalcular ROAS quando CRM atualiza
let _dadosMetaGlobal = null;

// Calcular datas do período selecionado
function getPeriodoSelecionado() {
  const hoje = new Date();
  hoje.setHours(23, 59, 59, 999);
  let inicio, fim;

  const fmt = d => [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');

  const ontem = new Date();
  ontem.setDate(ontem.getDate() - 1);

  switch (periodoAtual) {
    case 'hoje':
      inicio = fmt(hoje);
      fim    = fmt(hoje);
      break;
    case 'ontem':
      inicio = fmt(ontem);
      fim    = fmt(ontem);
      break;
    case '7d': {
      const ini = new Date(ontem);
      ini.setDate(ini.getDate() - 6);
      inicio = fmt(ini);
      fim    = fmt(ontem);
      break;
    }
    case '15d': {
      const ini = new Date(ontem);
      ini.setDate(ini.getDate() - 14);
      inicio = fmt(ini);
      fim    = fmt(ontem);
      break;
    }
    case '30d': {
      const ini = new Date(ontem);
      ini.setDate(ini.getDate() - 29);
      inicio = fmt(ini);
      fim    = fmt(ontem);
      break;
    }
    case 'mes-atual': {
      const ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
      inicio = fmt(ini);
      fim    = fmt(hoje);
      break;
    }
    case 'custom':
      inicio = dataInicioCustom || fmt(hoje);
      fim    = dataFimCustom    || fmt(hoje);
      break;
    default: {
      const ini = new Date(ontem);
      ini.setDate(ini.getDate() - 6);
      inicio = fmt(ini);
      fim    = fmt(ontem);
    }
  }

  return { inicio, fim };
}

function setPeriodo(periodo) {
  periodoAtual = periodo;
  document.querySelectorAll('.btn-periodo').forEach(btn => {
    btn.classList.toggle('ativo', btn.dataset.periodo === periodo);
  });
  const customPicker = document.getElementById('periodo-custom');
  if (customPicker) {
    customPicker.style.display = periodo === 'custom' ? 'flex' : 'none';
  }
}

// Mostrar skeletons de carregamento
function mostrarSkeletons() {
  ['aba-geral','aba-trafego','aba-crm','aba-instagram'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.innerHTML = `
        <div class="secao-titulo skeleton-titulo skeleton"></div>
        <div class="grid-cards">
          ${Array(6).fill('<div class="card skeleton" style="height:140px"></div>').join('')}
        </div>
        <div class="grafico-wrapper skeleton" style="height:300px"></div>
      `;
    }
  });
}

// Atualizar timestamp da última atualização
function atualizarTimestamp() {
  const el = document.getElementById('ultima-atualizacao');
  if (el) {
    const agora = new Date();
    el.textContent = `Atualizado em ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  }
}

// Renderizar a aba Visão Geral com dados consolidados
async function renderizarVisaoGeral(dadosMeta, dadosInstagram, dadosCRM, dataInicio, dataFim, roasCRM) {
  const container = document.getElementById('aba-geral');

  const metricas = dadosCRM ? calcularMetricasCRM(filtrarPorPeriodo(dadosCRM, dataInicio, dataFim)) : null;

  const cardsDestaqueHTML = [
    renderCard({ label: 'Investimento Total', valor: dadosMeta ? formatBRL(dadosMeta.spend) : '—', icon: iconeDinheiro(), variacao: null, destaque: true }),
    `<div id="roas-card-geral">${renderCardROAS(roasCRM, true)}</div>`,
    renderCard({ label: 'Total de Leads',     valor: metricas ? formatNum(metricas.totalLeads) : '—', icon: iconeLeads(),      variacao: null, destaque: true }),
    renderCard({ label: 'Fechamentos',         valor: metricas ? formatNum(metricas.fechamentos) : '—', icon: iconeCheck(),    variacao: null, destaque: true }),
    renderCard({ label: 'Seguidores Ganhos', valor: dadosInstagram?.seguidoresGanhos != null ? `+${formatNum(dadosInstagram.seguidoresGanhos)}` : '—', icon: iconeSeguidores(), variacao: dadosInstagram?.variacoes?.ganhos ?? null, destaque: true }),
  ].join('');

  const miniCards = [
    { label: 'Taxa de Qualificação', valor: metricas ? `${metricas.taxaQualificacao}%` : '—', icon: iconePct() },
    { label: 'Ticket Médio', valor: metricas ? formatBRL(metricas.ticketMedio) : '—', icon: iconeDinheiro() },
    { label: 'Custo por Lead', valor: (dadosMeta && metricas?.totalLeads) ? formatBRL(dadosMeta.spend / metricas.totalLeads) : '—', icon: iconeCusto() },
    { label: 'Alcance Instagram', valor: dadosInstagram ? formatNum(dadosInstagram.reach) : '—', icon: iconeAlcance(), variacao: dadosInstagram?.variacoes?.reach ?? null },
  ];

  container.innerHTML = `
    <div class="secao-titulo">
      <h2>Visão Geral</h2>
      <span class="secao-sub">Resumo executivo do período</span>
    </div>
    <div class="grid-cards grid-destaque">
      ${cardsDestaqueHTML}
    </div>
    <div class="graficos-row">
      <div class="grafico-wrapper">
        <h3>Investimento vs Fechamentos</h3>
        <canvas id="grafico-geral-linha"></canvas>
      </div>
      <div class="grafico-wrapper">
        <h3>Custo por Conversa por Semana</h3>
        <canvas id="grafico-custo-conversa"></canvas>
      </div>
    </div>
    <div class="grid-cards grid-mini">
      ${miniCards.map(c => renderCard(c)).join('')}
    </div>
  `;

  // Gráficos da visão geral (dados simplificados com o que temos)
  if (dadosMeta) {
    fetchMetaInsightsDiarios(dataInicio, dataFim).then(diarios => {
      if (diarios.length > 0) {
        // Calcular fechamentos por dia a partir do CRM
        const fechamentosPorDia = {};
        if (dadosCRM) {
          const dadosFiltrados = filtrarPorPeriodo(dadosCRM, dataInicio, dataFim);
          dadosFiltrados
            .filter(r => (r['Status'] || '').replace(/\s+/g, ' ').trim().toLowerCase() === 'agendado')
            .forEach(r => {
              // Identificar o campo de data correto (pode ser 'Data de contato' ou 'Data da consulta')
              const campoData = r['Data de contato'] !== undefined ? 'Data de contato' : 'Data da consulta';
              const data = normalizarData(r[campoData]);
              if (data) fechamentosPorDia[data] = (fechamentosPorDia[data] || 0) + 1;
            });
        }

        // Verificar qual campo de data os diários usam (pode ser 'data', 'date', 'dia')
        // e mapear fechamentos para cada dia da série Meta
        const campoDiario = diarios[0]?.data !== undefined ? 'data'
          : diarios[0]?.date !== undefined ? 'date'
          : diarios[0]?.dia  !== undefined ? 'dia'
          : 'data';

        const fechamentosSerie = diarios.map(d => fechamentosPorDia[d[campoDiario]] || 0);

        renderizarGraficoGeralLinha(diarios, fechamentosSerie);
        const semanas = calcularSemanas(diarios);
        renderizarGraficoCustoConversa(semanas);
      }
    });
  }
}

// Agrupar dados diários em semanas para o gráfico de barras
function calcularSemanas(diarios) {
  const semanas = [];
  for (let i = 0; i < diarios.length; i += 7) {
    const bloco = diarios.slice(i, i + 7);
    const investTotal = bloco.reduce((acc, d) => acc + d.investimento, 0);
    const label = `Sem ${Math.floor(i / 7) + 1}`;
    semanas.push({ label, custo: investTotal > 0 ? investTotal / Math.max(bloco.length, 1) : 0 });
  }
  return semanas;
}

// Inicializar todo o dashboard
async function inicializarDashboard() {
  mostrarSkeletons();
  const { inicio, fim } = getPeriodoSelecionado();

  // Buscar todas as fontes em paralelo
  const [resultMeta, resultInstagram, resultCRM] = await Promise.allSettled([
    fetchMetaInsights(inicio, fim),
    fetchInstagramInsights(inicio, fim),
    fetchSheetData(),
  ]);

  const dadosMeta = resultMeta.status === 'fulfilled' ? resultMeta.value : null;
  const dadosInstagram = resultInstagram.status === 'fulfilled' ? resultInstagram.value : null;
  const dadosCRM = resultCRM.status === 'fulfilled' ? resultCRM.value : null;

  // Log de erros sem quebrar o dashboard
  if (resultMeta.status === 'rejected') console.error('Meta falhou:', resultMeta.reason);
  if (resultInstagram.status === 'rejected') console.error('Instagram falhou:', resultInstagram.reason);
  if (resultCRM.status === 'rejected') console.error('CRM falhou:', resultCRM.reason);

  // Salvar Meta globalmente para recálculo de ROAS quando CRM fizer auto-refresh
  _dadosMetaGlobal = dadosMeta;

  // ROAS cruzado: leads Tráfego Pago + Compareceu + ticket válido / investimento Meta
  const dadosCRMPeriodo = dadosCRM ? filtrarPorPeriodo(dadosCRM, inicio, fim) : null;
  const roasCRM = dadosCRMPeriodo
    ? calcularROASTrafegoPago(dadosCRMPeriodo, dadosMeta?.spend || 0)
    : null;

  // Renderizar cada aba
  await Promise.allSettled([
    renderizarTrafego(dadosMeta, inicio, fim, roasCRM),
    renderizarInstagram(dadosInstagram),
    renderizarCRM(dadosCRM, inicio, fim) || Promise.resolve(),
  ]);

  renderizarVisaoGeral(dadosMeta, dadosInstagram, dadosCRM, inicio, fim, roasCRM);

  // Salvar snapshot no Supabase
  await salvarSnapshotDiario(
    dadosMeta,
    dadosCRM ? { metricas: calcularMetricasCRM(filtrarPorPeriodo(dadosCRM, inicio, fim)) } : null
  );

  atualizarTimestamp();
}

// =====================================================
// UTILITÁRIOS DE FORMATAÇÃO E RENDERIZAÇÃO
// =====================================================

function formatBRL(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function formatNum(valor) {
  return Number(valor || 0).toLocaleString('pt-BR');
}

function formatPct(valor) {
  return `${Number(valor || 0).toFixed(2)}%`;
}

function calcVariacao(atual, anterior) {
  if (!anterior || anterior === 0) return null;
  const pct = ((atual - anterior) / anterior) * 100;
  return pct.toFixed(1);
}

function renderVariacao(pct, inversao = false) {
  if (pct === null || pct === undefined) return '';

  // Formato novo: { valor: '12.5', direcao: 'up' | 'down' } — usado pelo Instagram
  if (typeof pct === 'object' && pct.valor !== undefined) {
    const melhor = inversao ? pct.direcao === 'down' : pct.direcao === 'up';
    const cor  = melhor ? 'verde' : 'vermelho';
    const seta = pct.direcao === 'up' ? '↑' : '↓';
    return `<div class="card-variacao variacao-${cor}">${seta} ${pct.valor}% vs período anterior</div>`;
  }

  // Formato antigo: número ou string — usado pelo Meta Ads
  const num = Number(pct);
  if (isNaN(num)) return '';
  const melhor = inversao ? num < 0 : num > 0;
  const cor  = melhor ? 'verde' : 'vermelho';
  const seta = num > 0 ? '↑' : '↓';
  return `<div class="card-variacao variacao-${cor}">${seta} ${Math.abs(num)}% vs período anterior</div>`;
}

function renderErro(msg, funcao) {
  return `
    <div class="erro-container">
      <div class="erro-icone">⚠</div>
      <p class="erro-msg">${msg}</p>
      <button class="btn-tentar" onclick="${funcao}(getPeriodoSelecionado().inicio, getPeriodoSelecionado().fim).then(d => console.log(d))">
        Tentar novamente
      </button>
    </div>
  `;
}

function renderCard({ label, valor, icon, variacao, inversao = false, destaque = false, corValor = '' }) {
  return `
    <div class="card ${destaque ? 'card-destaque' : ''}">
      <div class="card-header">
        <span class="card-label">${label}</span>
        <span class="card-icon">${icon}</span>
      </div>
      <div class="card-valor ${corValor ? 'valor-' + corValor : ''}">${valor}</div>
      ${renderVariacao(variacao, inversao)}
    </div>
  `;
}

// =====================================================
// CARD DE ROAS CRUZADO (CRM × Meta Ads)
// =====================================================

function renderCardROAS(roasCRM, destaque = false) {
  const semDados = !roasCRM || roasCRM.semDados;
  let valor   = '—';
  let subInfo = '';

  if (!semDados) {
    valor = `${roasCRM.roas.toFixed(2)}x`;
    subInfo = `
      <div class="card-roas-sub">Receita atribuída: ${formatBRL(roasCRM.receita)}</div>
      <div class="card-roas-sub">Baseado em ${formatNum(roasCRM.fechamentos)} fechamento${roasCRM.fechamentos !== 1 ? 's' : ''} via tráfego pago</div>
    `;
  }

  return `
    <div class="card${destaque ? ' card-destaque' : ''}">
      <div class="card-header">
        <span class="card-label">ROAS</span>
        <span class="card-icon">${iconeROAS()}</span>
      </div>
      <div class="card-valor">${valor}</div>
      ${subInfo}
    </div>
  `;
}

// Atualiza os cards de ROAS já renderizados (chamado quando CRM faz auto-refresh)
function atualizarCardsROAS() {
  const { inicio, fim } = getPeriodoSelecionado();
  const dadosCRMPeriodo = filtrarPorPeriodo(crmState.dadosBrutos, inicio, fim);
  const roasCRM = calcularROASTrafegoPago(dadosCRMPeriodo, _dadosMetaGlobal?.spend || 0);

  const elTrafego = document.getElementById('roas-card-trafego');
  if (elTrafego) elTrafego.innerHTML = renderCardROAS(roasCRM, false);

  const elGeral = document.getElementById('roas-card-geral');
  if (elGeral) elGeral.innerHTML = renderCardROAS(roasCRM, true);
}

// =====================================================
// ÍCONES SVG INLINE
// =====================================================

const iconeSVG = (path, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${path}</svg>`;

const iconeDinheiro   = () => iconeSVG('<line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>');
const iconeOlho       = () => iconeSVG('<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>');
const iconeCursor     = () => iconeSVG('<path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"></path><path d="M13 13l6 6"></path>');
const iconeCPM        = () => iconeSVG('<rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line>');
const iconeCPC        = () => iconeSVG('<circle cx="12" cy="12" r="10"></circle><path d="M12 8v4l3 3"></path>');
const iconeCTR        = () => iconeSVG('<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline>');
const iconeChat       = () => iconeSVG('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>');
const iconeCusto      = () => iconeSVG('<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>');
const iconeROAS       = () => iconeSVG('<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline><polyline points="17 6 23 6 23 12"></polyline>');
const iconeSeguidores = () => iconeSVG('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path>');
const iconeSetaCima   = () => iconeSVG('<line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline>');
const iconeSetaBaixo  = () => iconeSVG('<line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline>');
const iconeAlcance    = () => iconeSVG('<circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>');
const iconeVisita     = () => iconeSVG('<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline>');
const iconeLeads      = () => iconeSVG('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle>');
const iconeQualificado= () => iconeSVG('<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline>');
const iconePct        = () => iconeSVG('<line x1="19" y1="5" x2="5" y2="19"></line><circle cx="6.5" cy="6.5" r="2.5"></circle><circle cx="17.5" cy="17.5" r="2.5"></circle>');
const iconeCheck      = () => iconeSVG('<polyline points="20 6 9 17 4 12"></polyline>');
const iconeTaxa       = () => iconeSVG('<line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line>');
const iconeReceita    = () => iconeSVG('<rect x="2" y="7" width="20" height="14" rx="2" ry="2"></rect><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path>');

// =====================================================
// SETUP DE EVENTOS
// =====================================================

document.addEventListener('DOMContentLoaded', () => {
  // Botões de período
  document.querySelectorAll('.btn-periodo').forEach(btn => {
    btn.addEventListener('click', () => {
      setPeriodo(btn.dataset.periodo);
      inicializarDashboard();
    });
  });

  // Período personalizado
  const btnAplicar = document.getElementById('btn-aplicar-custom');
  if (btnAplicar) {
    btnAplicar.addEventListener('click', () => {
      dataInicioCustom = document.getElementById('data-inicio-custom').value;
      dataFimCustom = document.getElementById('data-fim-custom').value;
      if (dataInicioCustom && dataFimCustom) {
        inicializarDashboard();
      }
    });
  }

  // Abas de navegação
  document.querySelectorAll('.nav-aba').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-aba').forEach(b => b.classList.remove('ativo'));
      document.querySelectorAll('.aba-conteudo').forEach(s => s.classList.remove('ativa'));
      btn.classList.add('ativo');
      const target = document.getElementById(`aba-${btn.dataset.aba}`);
      if (target) target.classList.add('ativa');
    });
  });

  // O auto-refresh do CRM é gerenciado internamente em sheets.js
});
