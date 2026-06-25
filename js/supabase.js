// =====================================================
// SUPABASE — persistência via REST API com fetch direto
// Headers explícitos em todas as requisições.
// =====================================================

function sbHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json',
    'apikey': CONFIG.SUPABASE_KEY,
    'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`,
    ...extra,
  };
}

function sbUrl(tabela, query = '') {
  return `${CONFIG.SUPABASE_URL}/rest/v1/${tabela}${query ? '?' + query : ''}`;
}

// -----------------------------------------------------
// Upsert genérico por tabela — resolve conflito pela coluna `data`
// -----------------------------------------------------
async function salvarMetricasDoDia(tabela, data, dados) {
  try {
    const resp = await fetch(sbUrl(tabela, 'on_conflict=data'), {
      method : 'POST',
      headers: sbHeaders({ 'Prefer': 'resolution=merge-duplicates,return=minimal' }),
      body   : JSON.stringify({ data, ...dados }),
    });
    if (!resp.ok) {
      const err = await resp.text();
      console.warn(`salvarMetricasDoDia (${tabela}):`, resp.status, err);
    }
  } catch (err) {
    console.warn(`salvarMetricasDoDia (${tabela}):`, err?.message);
  }
}

// -----------------------------------------------------
// Buscar histórico no período — retorna array de linhas
// -----------------------------------------------------
async function buscarHistorico(tabela, dataInicio, dataFim) {
  try {
    const query = [
      'select=*',
      `data=gte.${dataInicio}`,
      `data=lte.${dataFim}`,
      'order=data.asc',
    ].join('&');

    const resp = await fetch(sbUrl(tabela, query), {
      method: 'GET',
      headers: sbHeaders(),
    });

    if (!resp.ok) {
      const erro = await resp.text();
      console.warn(`Supabase histórico (${tabela}) ${resp.status}:`, erro);
      return [];
    }

    return await resp.json();
  } catch (err) {
    console.warn(`Supabase histórico (${tabela}):`, err?.message || err);
    return [];
  }
}

// -----------------------------------------------------
// [DESATIVADO] Funções de seguidores via Supabase
// Substituídas pela API follows_and_unfollows (buscarFollowsAPI em instagram.js).
// Mantidas comentadas para reversão se necessário.
// -----------------------------------------------------

// async function salvarSeguidoresDia(totalSeguidores, ganhos = null, perdidos = null) { ... }
// async function buscarRegistroPorData(data) { ... }
// async function buscarRegistroHoje() { ... }
// async function buscarHistoricoSeguidores(dataInicio, dataFim) { ... }

// -----------------------------------------------------
// Snapshot diário completo (chamado pelo dashboard.js)
// -----------------------------------------------------
async function salvarSnapshotDiario(dadosMeta, dadosCRM) {
  const hoje = new Date().toISOString().split('T')[0];

  // Meta Ads
  if (dadosMeta) {
    const conversas    = Number(dadosMeta.conversas  || 0);
    const investimento = Number(dadosMeta.spend      || 0);
    await salvarMetricasDoDia('resfriar_metricas_meta', hoje, {
      investimento,
      impressoes          : Number(dadosMeta.impressions || 0),
      cliques_link        : Number(dadosMeta.clicks      || 0),
      cpm                 : Number(dadosMeta.cpm         || 0),
      cpc                 : Number(dadosMeta.cpc         || 0),
      ctr                 : Number(dadosMeta.ctr         || 0),
      conversas_iniciadas : conversas,
      custo_por_conversa  : conversas > 0 ? investimento / conversas : 0,
    });
  }

  // CRM
  if (dadosCRM?.metricas) {
    const m = dadosCRM.metricas;
    await salvarMetricasDoDia('resfriar_metricas_crm', hoje, {
      total_leads       : Number(m.totalLeads        || 0),
      leads_qualificados: Number(m.leadsQualificados || 0),
      total_fechamentos : Number(m.fechamentos       || 0),
      ticket_medio      : Number(m.ticketMedio       || 0),
      taxa_qualificacao : parseFloat(m.taxaQualificacao) || 0,
      taxa_fechamento   : parseFloat(m.taxaFechamento)   || 0,
    });
  }
}
