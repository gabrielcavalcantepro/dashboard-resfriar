// =====================================================
// CRM — Google Sheets API v4 com chave pública
// A planilha deve estar compartilhada como "qualquer
// pessoa com o link pode visualizar".
// =====================================================

// Estado global da aba CRM
let crmState = {
  dadosBrutos: [],       // todos os dados sem filtro de período
  dados: [],             // dados filtrados pelo período global
  dadosFiltrados: [],    // dados após filtros internos (busca + vendedor)
  paginaAtual: 1,
  itensPorPagina: 10,
  vendedorFiltro: '',
  buscaFiltro: '',
  dataInicioFiltro: '',
  dataFimFiltro: '',
};

let crmRefreshInterval = null;

// -----------------------------------------------------
// BUSCA DE DADOS
// -----------------------------------------------------

async function fetchSheetData() {
  if (!CONFIG.SHEETS_ID || !CONFIG.SHEETS_API_KEY || !CONFIG.SHEETS_ABA) {
    console.info('CRM não configurado — pulando busca do Sheets.');
    return null;
  }
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${CONFIG.SHEETS_ID}/values/${encodeURIComponent(CONFIG.SHEETS_ABA)}?key=${CONFIG.SHEETS_API_KEY}`;

  const resp = await fetch(url);
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Sheets API: ${resp.status}`);
  }

  const json = await resp.json();
  const linhas = json.values || [];
  if (linhas.length < 2) return [];

  const header = linhas[0].map(h => h.trim());

  return linhas.slice(1)
    .filter(row => row.some(cel => (cel || '').trim() !== ''))
    .map(row => {
      const obj = {};
      header.forEach((col, i) => {
        obj[col] = (row[i] || '').trim();
      });
      return obj;
    });
}

// -----------------------------------------------------
// FILTROS E MÉTRICAS
// -----------------------------------------------------

// Normalizar data de qualquer formato para aaaa-mm-dd
// Suporta: "DD/MM/AAAA", "DD/MM/AAAA HH:MM", "AAAA-MM-DD", "AAAA-MM-DD HH:MM"
function normalizarData(raw) {
  if (!raw) return '';
  raw = raw.trim();
  // Formato DD/MM/AAAA (com ou sem hora) — regex extrai só os grupos numéricos
  const matchBR = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (matchBR) {
    const [, d, m, a] = matchBR;
    return `${a}-${m}-${d}`;
  }
  // Já em AAAA-MM-DD — descarta hora se existir
  return raw.slice(0, 10);
}

function filtrarPorPeriodo(dados, dataInicio, dataFim) {
  if (!dataInicio || !dataFim) return dados;
  return dados.filter(row => {
    const data = normalizarData(row['Data de contato']);
    return data >= dataInicio && data <= dataFim;
  });
}

// Helper: normaliza status antes de qualquer comparação
// Trata espaços extras, non-breaking spaces e variações de caixa
const normStatus = r => (r['Status'] || '').replace(/\s+/g, ' ').trim().toLowerCase();

function calcularMetricasCRM(dados) {
  const totalLeads = dados.length;

  const leadsQualificados = dados.filter(r =>
    (r['Lead Qualificado?'] || '').trim().toLowerCase() === 'sim'
  ).length;

  // Match exato: apenas "Compareceu" conta como fechamento
  const leadsFechados = dados.filter(r => normStatus(r) === 'compareceu');
  const fechamentos   = leadsFechados.length;

  const taxaQualificacao = totalLeads > 0
    ? (leadsQualificados / totalLeads * 100).toFixed(1)
    : '0.0';

  const taxaFechamento = leadsQualificados > 0
    ? (fechamentos / leadsQualificados * 100).toFixed(1)
    : '0.0';

  // Ticket médio calculado APENAS dos leads que compareceram e têm valor > 0
  const ticketsFechamentos = leadsFechados
    .map(r => parseTicketValor(r['Ticket Médio (R$)']))
    .filter(v => v > 0);

  const ticketMedio = ticketsFechamentos.length > 0
    ? ticketsFechamentos.reduce((a, b) => a + b, 0) / ticketsFechamentos.length
    : 0;

  const receitaTotal = ticketMedio * fechamentos;

  return { totalLeads, leadsQualificados, taxaQualificacao, fechamentos, taxaFechamento, ticketMedio, receitaTotal };
}

// Calcular ROAS cruzando leads de Tráfego Pago com investimento Meta Ads
function calcularROASTrafegoPago(dados, investimento) {
  if (!dados || dados.length === 0) {
    return { receita: 0, fechamentos: 0, roas: 0, semDados: true };
  }

  const leads = dados.filter(r => {
    const fonte  = (r['Fonte'] || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const ticket = parseTicketValor(r['Ticket Médio (R$)']);
    return fonte === 'tráfego pago' && normStatus(r) === 'compareceu' && ticket > 0;
  });

  const receita     = leads.reduce((acc, r) => acc + parseTicketValor(r['Ticket Médio (R$)']), 0);
  const fechamentos = leads.length;
  const spend       = Number(investimento) || 0;
  const roas        = spend > 0 ? receita / spend : 0;

  return { receita, fechamentos, roas, semDados: false };
}

// Parse de ticket — trata todos os formatos da planilha:
// "R$ 500" → 500 | "R$ 1.500" → 1500 | "1.000,00" → 1000
// "gratuita"/"gratuito" → 0 | "" → 0
function parseTicketValor(val) {
  if (!val) return 0;
  const lower = val.toString().toLowerCase().trim();
  if (lower === 'gratuita' || lower === 'gratuito') return 0;
  const num = parseFloat(
    val.toString()
      .replace(/R\$\s*/g, '')   // remove "R$" e espaço seguinte
      .replace(/\./g, '')        // remove separador de milhar (1.500 → 1500)
      .replace(',', '.')         // troca vírgula decimal por ponto
      .trim()
  );
  return isNaN(num) ? 0 : num;
}

// Calcular ranking de vendedores com base nos dados do período
function calcularRankingVendedores(dados) {
  const mapa = {};

  dados.forEach(r => {
    const nome = (r['Vendedor'] || '').replace(/\s+/g, ' ').trim() || 'Sem vendedor';
    if (!mapa[nome]) mapa[nome] = { leads: 0, qualificados: 0, fechamentos: 0, tickets: [] };

    mapa[nome].leads++;

    if ((r['Lead Qualificado?'] || '').toLowerCase() === 'sim') {
      mapa[nome].qualificados++;
    }

    if (normStatus(r) === 'compareceu') {
      mapa[nome].fechamentos++;
      const ticket = parseTicketValor(r['Ticket Médio (R$)']);
      if (ticket > 0) mapa[nome].tickets.push(ticket);
    }
  });

  return Object.entries(mapa)
    .map(([nome, d]) => {
      const ticketMedio = d.tickets.length > 0
        ? d.tickets.reduce((a, b) => a + b, 0) / d.tickets.length
        : 0;
      return {
        nome,
        leads        : d.leads,
        qualificados : d.qualificados,
        fechamentos  : d.fechamentos,
        taxaConversao: d.leads > 0 ? (d.fechamentos / d.leads * 100).toFixed(1) : '0.0',
        ticketMedio,
        receita      : ticketMedio * d.fechamentos,
      };
    })
    .sort((a, b) => b.fechamentos - a.fechamentos || b.receita - a.receita);
}

function renderizarRankingVendedores(ranking) {
  if (!ranking || ranking.length === 0) return '';

  const medalhas = ['🥇', '🥈', '🥉'];
  const classesLinha = ['rank-ouro', 'rank-prata', 'rank-bronze'];

  const linhas = ranking.map((v, i) => {
    const medalha = i < 3 ? medalhas[i] : `${i + 1}`;
    const cls = i < 3 ? classesLinha[i] : '';
    return `
      <tr class="${cls}">
        <td class="rank-pos">${medalha}</td>
        <td class="rank-nome">${v.nome}</td>
        <td>${formatNum(v.leads)}</td>
        <td>${formatNum(v.qualificados)}</td>
        <td><strong>${formatNum(v.fechamentos)}</strong></td>
        <td>${v.taxaConversao}%</td>
        <td>${v.ticketMedio > 0 ? formatBRL(v.ticketMedio) : '—'}</td>
        <td>${v.receita > 0 ? formatBRL(v.receita) : '—'}</td>
      </tr>`;
  }).join('');

  return `
    <div class="ranking-wrapper">
      <div class="secao-titulo-interna">
        <h3>Ranking de Vendedores</h3>
        <span class="secao-sub">Baseado no período filtrado</span>
      </div>
      <div class="tabela-wrapper">
        <table class="tabela-crm tabela-ranking">
          <thead>
            <tr>
              <th>#</th>
              <th>Vendedor</th>
              <th>Leads</th>
              <th>Qualificados</th>
              <th>Fechamentos</th>
              <th>Taxa de Conversão</th>
              <th>Ticket Médio</th>
              <th>Receita</th>
            </tr>
          </thead>
          <tbody>${linhas}</tbody>
        </table>
      </div>
    </div>`;
}

// -----------------------------------------------------
// RANKING DE PROCEDIMENTOS
// -----------------------------------------------------

function calcularRankingProcedimentos(dados) {
  const mapa = {};

  dados.forEach(r => {
    const proc = (r['Procedimento'] || '').replace(/\s+/g, ' ').trim() || 'Não informado';
    if (!mapa[proc]) mapa[proc] = { leads: 0, qualificados: 0, fechamentos: 0, tickets: [] };

    mapa[proc].leads++;

    if ((r['Lead Qualificado?'] || '').toLowerCase() === 'sim') {
      mapa[proc].qualificados++;
    }

    if (normStatus(r) === 'compareceu') {
      mapa[proc].fechamentos++;
      const ticket = parseTicketValor(r['Ticket Médio (R$)']);
      if (ticket > 0) mapa[proc].tickets.push(ticket);
    }
  });

  return Object.entries(mapa)
    .map(([proc, d]) => {
      const ticketMedio = d.tickets.length > 0
        ? d.tickets.reduce((a, b) => a + b, 0) / d.tickets.length
        : 0;
      return {
        proc,
        leads        : d.leads,
        qualificados : d.qualificados,
        fechamentos  : d.fechamentos,
        ticketMedio,
        receita      : ticketMedio * d.fechamentos,
      };
    })
    .sort((a, b) => b.leads - a.leads);
}

function renderizarRankingProcedimentos(ranking) {
  if (!ranking || ranking.length === 0) return '';

  const linhas = ranking.map((v, i) => `
    <tr>
      <td class="rank-pos">${i + 1}</td>
      <td class="rank-nome">${v.proc}</td>
      <td>${formatNum(v.leads)}</td>
      <td>${formatNum(v.qualificados)}</td>
      <td><strong>${formatNum(v.fechamentos)}</strong></td>
      <td>${v.ticketMedio > 0 ? formatBRL(v.ticketMedio) : '—'}</td>
      <td>${v.receita > 0 ? formatBRL(v.receita) : '—'}</td>
    </tr>`).join('');

  return `
    <div class="ranking-wrapper">
      <div class="secao-titulo-interna">
        <h3>Ranking de Procedimentos</h3>
        <span class="secao-sub">Baseado no período filtrado</span>
      </div>
      <div class="tabela-wrapper">
        <table class="tabela-crm tabela-ranking">
          <thead>
            <tr>
              <th>#</th>
              <th>Procedimento</th>
              <th>Leads</th>
              <th>Qualificados</th>
              <th>Fechamentos</th>
              <th>Ticket Médio</th>
              <th>Receita</th>
            </tr>
          </thead>
          <tbody>${linhas}</tbody>
        </table>
      </div>
    </div>`;
}

// -----------------------------------------------------
// RANKING DE FONTES
// -----------------------------------------------------

function calcularRankingFontes(dados) {
  const mapa = {};

  dados.forEach(r => {
    const fonte = (r['Fonte'] || '').replace(/\s+/g, ' ').trim() || 'Não informado';
    if (!mapa[fonte]) mapa[fonte] = { leads: 0, qualificados: 0, fechamentos: 0, tickets: [] };

    mapa[fonte].leads++;

    if ((r['Lead Qualificado?'] || '').toLowerCase() === 'sim') {
      mapa[fonte].qualificados++;
    }

    if (normStatus(r) === 'compareceu') {
      mapa[fonte].fechamentos++;
      const ticket = parseTicketValor(r['Ticket Médio (R$)']);
      if (ticket > 0) mapa[fonte].tickets.push(ticket);
    }
  });

  return Object.entries(mapa)
    .map(([fonte, d]) => {
      const ticketMedio = d.tickets.length > 0
        ? d.tickets.reduce((a, b) => a + b, 0) / d.tickets.length
        : 0;
      return {
        fonte,
        leads        : d.leads,
        qualificados : d.qualificados,
        fechamentos  : d.fechamentos,
        taxaConversao: d.leads > 0 ? (d.fechamentos / d.leads * 100).toFixed(1) : '0.0',
        ticketMedio,
        receita      : ticketMedio * d.fechamentos,
      };
    })
    .sort((a, b) => b.leads - a.leads);
}

function renderizarRankingFontes(ranking) {
  if (!ranking || ranking.length === 0) return '';

  const linhas = ranking.map((v, i) => `
    <tr>
      <td class="rank-pos">${i + 1}</td>
      <td class="rank-nome">${v.fonte}</td>
      <td>${formatNum(v.leads)}</td>
      <td>${formatNum(v.qualificados)}</td>
      <td><strong>${formatNum(v.fechamentos)}</strong></td>
      <td>${v.taxaConversao}%</td>
      <td>${v.ticketMedio > 0 ? formatBRL(v.ticketMedio) : '—'}</td>
      <td>${v.receita > 0 ? formatBRL(v.receita) : '—'}</td>
    </tr>`).join('');

  return `
    <div class="ranking-wrapper">
      <div class="secao-titulo-interna">
        <h3>Ranking de Fontes</h3>
        <span class="secao-sub">Baseado no período filtrado</span>
      </div>
      <div class="tabela-wrapper">
        <table class="tabela-crm tabela-ranking">
          <thead>
            <tr>
              <th>#</th>
              <th>Fonte</th>
              <th>Leads</th>
              <th>Qualificados</th>
              <th>Fechamentos</th>
              <th>Taxa de Conversão</th>
              <th>Ticket Médio</th>
              <th>Receita</th>
            </tr>
          </thead>
          <tbody>${linhas}</tbody>
        </table>
      </div>
    </div>`;
}

// -----------------------------------------------------
// RENDERIZAÇÃO PRINCIPAL DA ABA CRM
// -----------------------------------------------------

async function renderizarCRM(dadosBrutos, dataInicio, dataFim) {
  const container = document.getElementById('aba-crm');
  if (!container) return;

  // Se recebeu dados novos, armazenar o bruto completo
  if (dadosBrutos !== null) {
    crmState.dadosBrutos = dadosBrutos || [];
  }

  // Filtrar pelo período global do dashboard
  const dadosPeriodo = filtrarPorPeriodo(crmState.dadosBrutos, dataInicio, dataFim);
  crmState.dados = dadosPeriodo;

  // Resetar filtros internos ao trocar de período
  crmState.buscaFiltro = '';
  crmState.vendedorFiltro = '';
  crmState.dataInicioFiltro = '';
  crmState.dataFimFiltro = '';
  crmState.dadosFiltrados = dadosPeriodo;
  crmState.paginaAtual = 1;

  const m = calcularMetricasCRM(dadosPeriodo);

  // Vendedores únicos para o dropdown
  const vendedores = [...new Set(
    crmState.dadosBrutos.map(r => (r['Vendedor'] || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
  )].sort();

  const cards = [
    { label: 'Total de Leads',       valor: formatNum(m.totalLeads),        icon: iconeLeads(),      variacao: null },
    { label: 'Leads Qualificados',   valor: formatNum(m.leadsQualificados),  icon: iconeQualificado(),variacao: null },
    { label: 'Taxa de Qualificação', valor: `${m.taxaQualificacao}%`,        icon: iconePct(),        variacao: null },
    { label: 'Fechamentos',          valor: formatNum(m.fechamentos),        icon: iconeCheck(),      variacao: null },
    { label: 'Taxa de Fechamento',   valor: `${m.taxaFechamento}%`,          icon: iconeTaxa(),       variacao: null },
    { label: 'Ticket Médio',         valor: formatBRL(m.ticketMedio),        icon: iconeDinheiro(),   variacao: null },
    { label: 'Receita Estimada',     valor: formatBRL(m.receitaTotal),       icon: iconeReceita(),    variacao: null },
  ];

  container.innerHTML = `
    <div class="secao-titulo">
      <h2>CRM — Leads e Fechamentos</h2>
      <span class="secao-sub">Google Sheets · atualiza a cada 5 min</span>
      <button class="btn-atualizar" id="btn-atualizar-crm" title="Buscar dados agora">
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"
             fill="none" stroke="currentColor" stroke-width="2.5"
             stroke-linecap="round" stroke-linejoin="round">
          <polyline points="23 4 23 10 17 10"></polyline>
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
        </svg>
        Atualizar
      </button>
    </div>

    <div class="grid-cards">
      ${cards.map(c => renderCard(c)).join('')}
    </div>

    ${renderizarRankingVendedores(calcularRankingVendedores(dadosPeriodo))}
    ${renderizarRankingProcedimentos(calcularRankingProcedimentos(dadosPeriodo))}
    ${renderizarRankingFontes(calcularRankingFontes(dadosPeriodo))}

    <div class="crm-filtros">
      <input type="text" id="crm-busca" placeholder="Buscar por nome ou número..."
             class="input-busca" value="${crmState.buscaFiltro}">

      <select id="crm-vendedor" class="select-filtro">
        <option value="">Todos os vendedores</option>
        ${vendedores.map(v => `<option value="${v}" ${crmState.vendedorFiltro === v ? 'selected' : ''}>${v}</option>`).join('')}
      </select>

      <div class="filtro-datas">
        <input type="date" id="crm-data-inicio" class="input-data"
               value="${crmState.dataInicioFiltro}" placeholder="Data início">
        <span class="filtro-sep">até</span>
        <input type="date" id="crm-data-fim" class="input-data"
               value="${crmState.dataFimFiltro}" placeholder="Data fim">
        <button class="btn-limpar-datas" id="btn-limpar-datas-crm">Limpar</button>
      </div>
    </div>

    <div class="tabela-wrapper">
      <table class="tabela-crm" id="tabela-crm">
        <thead>
          <tr>
            <th>Data</th>
            <th>Vendedor</th>
            <th>Nome do Lead</th>
            <th>Número</th>
            <th>Fonte</th>
            <th>Qualificado</th>
            <th>Procedimento</th>
            <th>Ticket</th>
            <th>Status</th>
            <th>Agendamento</th>
          </tr>
        </thead>
        <tbody id="tabela-crm-body"></tbody>
      </table>
      <div class="paginacao" id="crm-paginacao"></div>
    </div>
  `;

  renderizarTabelaCRM();
  configurarFiltrosCRM(dataInicio, dataFim);
  configurarAutoRefreshCRM(dataInicio, dataFim);

  // Salvar snapshot no Supabase
  const hoje = new Date().toISOString().split('T')[0];
  salvarMetricasDoDia('resfriar_metricas_crm', hoje, {
    total_leads: m.totalLeads,
    leads_qualificados: m.leadsQualificados,
    total_fechamentos: m.fechamentos,
    ticket_medio: m.ticketMedio,
    taxa_qualificacao: parseFloat(m.taxaQualificacao),
    taxa_fechamento: parseFloat(m.taxaFechamento),
  });
}

// -----------------------------------------------------
// TABELA E PAGINAÇÃO
// -----------------------------------------------------

function aplicarFiltrosCRM() {
  const busca = crmState.buscaFiltro.toLowerCase();
  const vendedor = crmState.vendedorFiltro;
  const di = crmState.dataInicioFiltro;
  const df = crmState.dataFimFiltro;

  crmState.dadosFiltrados = crmState.dados.filter(r => {
    const matchBusca = !busca ||
      (r['Nome do Lead'] || '').toLowerCase().includes(busca) ||
      (r['Numero'] || '').includes(busca);

    const matchVendedor = !vendedor || (r['Vendedor'] || '').replace(/\s+/g, ' ').trim() === vendedor;

    let matchData = true;
    if (di || df) {
      const data = normalizarData(r['Data de contato']);
      if (di && data < di) matchData = false;
      if (df && data > df) matchData = false;
    }

    return matchBusca && matchVendedor && matchData;
  });

  crmState.paginaAtual = 1;
  renderizarTabelaCRM();
}

function renderizarTabelaCRM() {
  const tbody = document.getElementById('tabela-crm-body');
  const paginacaoEl = document.getElementById('crm-paginacao');
  if (!tbody) return;

  const { dadosFiltrados, paginaAtual, itensPorPagina } = crmState;
  const inicio = (paginaAtual - 1) * itensPorPagina;
  const pagina = dadosFiltrados.slice(inicio, inicio + itensPorPagina);

  if (pagina.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;padding:32px;color:var(--texto-secundario)">Nenhum registro encontrado</td></tr>`;
  } else {
    tbody.innerHTML = pagina.map(r => renderLinhaCRM(r)).join('');
  }

  renderizarPaginacaoCRM(dadosFiltrados.length, paginacaoEl);
}

function renderLinhaCRM(r) {
  const status = r['Status'] || '';
  const fonte  = r['Fonte']  || '';
  const qualif = r['Lead Qualificado?'] || '';

  const statusNorm = status.replace(/\s+/g, ' ').trim().toLowerCase();
  let badgeStatus;
  if      (statusNorm === 'compareceu')       badgeStatus = `<span class="badge badge-verde">${status}</span>`;
  else if (statusNorm === 'não compareceu')   badgeStatus = `<span class="badge badge-vermelho">${status}</span>`;
  else if (statusNorm === 'desmarcou')        badgeStatus = `<span class="badge badge-laranja">${status}</span>`;
  else if (statusNorm === 'avaliando')        badgeStatus = `<span class="badge badge-amarelo">${status}</span>`;
  else if (statusNorm === 'fechado')          badgeStatus = `<span class="badge badge-cinza-escuro">${status}</span>`;
  else if (status)                            badgeStatus = `<span class="badge badge-cinza">${status}</span>`;
  else                                        badgeStatus = `<span class="badge badge-cinza">—</span>`;

  let classFonte = 'badge-cinza';
  if (/redes sociais/i.test(fonte))              classFonte = 'badge-azul';
  else if (/tizer/i.test(fonte))                 classFonte = 'badge-laranja';
  else if (/campanha/i.test(fonte))              classFonte = 'badge-roxo';
  const badgeFonte = fonte
    ? `<span class="badge ${classFonte}">${fonte}</span>`
    : '<span class="badge badge-cinza">—</span>';

  const badgeQualif = qualif.toLowerCase() === 'sim'
    ? `<span class="badge badge-verde">${qualif}</span>`
    : qualif
      ? `<span class="badge badge-vermelho">${qualif}</span>`
      : '<span class="badge badge-cinza">—</span>';

  return `<tr>
    <td>${r['Data de contato'] || '—'}</td>
    <td>${r['Vendedor'] || '—'}</td>
    <td>${r['Nome do Lead'] || '—'}</td>
    <td>${r['Numero'] || '—'}</td>
    <td>${badgeFonte}</td>
    <td>${badgeQualif}</td>
    <td>${r['Procedimento'] || '—'}</td>
    <td>${r['Ticket Médio (R$)'] || '—'}</td>
    <td>${badgeStatus}</td>
    <td>${r['Data Agendamento'] || '—'}</td>
  </tr>`;
}

function renderizarPaginacaoCRM(total, el) {
  if (!el) return;
  const { paginaAtual, itensPorPagina } = crmState;
  const totalPaginas = Math.ceil(total / itensPorPagina);

  let html = `<span class="paginacao-info">${total.toLocaleString('pt-BR')} registro${total !== 1 ? 's' : ''}</span>`;

  if (totalPaginas > 1) {
    html += `<div class="paginacao-btns">`;
    html += `<button onclick="irPagina(${paginaAtual - 1})" ${paginaAtual === 1 ? 'disabled' : ''}>←</button>`;

    for (let i = 1; i <= totalPaginas; i++) {
      if (i === 1 || i === totalPaginas || Math.abs(i - paginaAtual) <= 1) {
        html += `<button onclick="irPagina(${i})" class="${i === paginaAtual ? 'ativo' : ''}">${i}</button>`;
      } else if (Math.abs(i - paginaAtual) === 2) {
        html += `<span>…</span>`;
      }
    }

    html += `<button onclick="irPagina(${paginaAtual + 1})" ${paginaAtual === totalPaginas ? 'disabled' : ''}>→</button>`;
    html += `</div>`;
  }

  el.innerHTML = html;
}

function irPagina(pagina) {
  const totalPaginas = Math.ceil(crmState.dadosFiltrados.length / crmState.itensPorPagina);
  if (pagina < 1 || pagina > totalPaginas) return;
  crmState.paginaAtual = pagina;
  renderizarTabelaCRM();
}

// -----------------------------------------------------
// EVENTOS DE FILTRO E REFRESH
// -----------------------------------------------------

function configurarFiltrosCRM(dataInicio, dataFim) {
  const busca    = document.getElementById('crm-busca');
  const vendedor = document.getElementById('crm-vendedor');
  const diEl     = document.getElementById('crm-data-inicio');
  const dfEl     = document.getElementById('crm-data-fim');
  const limpar   = document.getElementById('btn-limpar-datas-crm');
  const atualizar= document.getElementById('btn-atualizar-crm');

  busca?.addEventListener('input', e => {
    crmState.buscaFiltro = e.target.value;
    aplicarFiltrosCRM();
  });

  vendedor?.addEventListener('change', e => {
    crmState.vendedorFiltro = e.target.value;
    aplicarFiltrosCRM();
  });

  diEl?.addEventListener('change', e => {
    crmState.dataInicioFiltro = e.target.value;
    aplicarFiltrosCRM();
  });

  dfEl?.addEventListener('change', e => {
    crmState.dataFimFiltro = e.target.value;
    aplicarFiltrosCRM();
  });

  limpar?.addEventListener('click', () => {
    crmState.dataInicioFiltro = '';
    crmState.dataFimFiltro = '';
    if (diEl) diEl.value = '';
    if (dfEl) dfEl.value = '';
    aplicarFiltrosCRM();
  });

  atualizar?.addEventListener('click', () => {
    forcarAtualizacaoCRM(dataInicio, dataFim);
  });
}

async function forcarAtualizacaoCRM(dataInicio, dataFim) {
  const btn = document.getElementById('btn-atualizar-crm');
  if (btn) {
    btn.disabled = true;
    btn.classList.add('girando');
  }
  try {
    const dados = await fetchSheetData();
    await renderizarCRM(dados, dataInicio, dataFim);
    if (typeof atualizarCardsROAS === 'function') atualizarCardsROAS();
  } catch (err) {
    console.error('Falha ao atualizar CRM:', err);
    const container = document.getElementById('aba-crm');
    if (container) {
      const erroEl = document.createElement('div');
      erroEl.className = 'crm-erro-inline';
      erroEl.textContent = 'Falha ao buscar dados. Verifique sua conexão.';
      container.prepend(erroEl);
      setTimeout(() => erroEl.remove(), 4000);
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.classList.remove('girando');
    }
  }
}

function configurarAutoRefreshCRM(dataInicio, dataFim) {
  // Limpar intervalo anterior para não acumular
  if (crmRefreshInterval) {
    clearInterval(crmRefreshInterval);
  }
  crmRefreshInterval = setInterval(async () => {
    try {
      const dados = await fetchSheetData();
      await renderizarCRM(dados, dataInicio, dataFim);
      if (typeof atualizarCardsROAS === 'function') atualizarCardsROAS();
    } catch (err) {
      console.warn('Auto-refresh CRM:', err);
    }
  }, 5 * 60 * 1000);
}
