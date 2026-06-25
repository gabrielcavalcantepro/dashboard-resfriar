// =====================================================
// META ADS — integração com a API de insights
// =====================================================

const META_BASE = 'https://graph.facebook.com/v21.0';

async function fetchMetaInsights(dataInicio, dataFim) {
  try {
    const params = new URLSearchParams({
      access_token: CONFIG.META_TOKEN,
      fields: 'spend,impressions,clicks,cpm,cpc,ctr,actions,action_values,cost_per_action_type',
      time_range: JSON.stringify({ since: dataInicio, until: dataFim }),
      level: 'account',
    });

    const url = `${META_BASE}/${CONFIG.AD_ACCOUNT_ID}/insights?${params}`;
    const resp = await fetch(url);

    // Sempre parsear o JSON antes de lançar — assim o body de erro fica disponível
    const json = await resp.json();

    if (!resp.ok || json.error) {
      const code = json.error?.code;
      const msg  = json.error?.message || `HTTP ${resp.status}`;
      console.error('Meta Ads erro detalhado:', {
        code,
        message    : msg,
        type       : json.error?.type,
        fbtrace_id : json.error?.fbtrace_id,
        status     : resp.status,
        url,
      });
      throw new Error(`[${code}] ${msg}`);
    }

    const raw = json.data?.[0] || {};
    return processarDadosMeta(raw);
  } catch (err) {
    console.error('Erro ao buscar Meta Insights:', err.message);
    throw err;
  }
}

// Buscar dados diários para o gráfico de linha
async function fetchMetaInsightsDiarios(dataInicio, dataFim) {
  try {
    const params = new URLSearchParams({
      access_token: CONFIG.META_TOKEN,
      fields: 'spend,impressions,clicks,actions',
      time_range: JSON.stringify({ since: dataInicio, until: dataFim }),
      time_increment: '1',
      level: 'account',
    });

    const url = `${META_BASE}/${CONFIG.AD_ACCOUNT_ID}/insights?${params}`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Meta API: ${resp.status}`);

    const json = await resp.json();
    if (json.error) throw new Error(json.error.message);

    return (json.data || []).map(d => ({
      data: d.date_start,
      investimento: Number(d.spend || 0),
      impressoes: Number(d.impressions || 0),
      cliques: Number(d.clicks || 0),
    }));
  } catch (err) {
    console.error('Erro ao buscar Meta diário:', err);
    return [];
  }
}

// Buscar dados diários por campanha — permite filtrar o gráfico por objetivo
async function fetchMetaInsightsDiariosCampanha(dataInicio, dataFim) {
  try {
    const params = new URLSearchParams({
      access_token   : CONFIG.META_TOKEN,
      fields         : 'campaign_id,spend,impressions,clicks',
      time_range     : JSON.stringify({ since: dataInicio, until: dataFim }),
      time_increment : '1',
      level          : 'campaign',
      limit          : '500',
    });
    const resp = await fetch(`${META_BASE}/${CONFIG.AD_ACCOUNT_ID}/insights?${params}`);
    const json = await resp.json();
    if (json.error) throw new Error(json.error.message);
    return (json.data || []).map(d => ({
      campaignId  : d.campaign_id,
      data        : d.date_start,
      investimento: Number(d.spend || 0),
      impressoes  : Number(d.impressions || 0),
      cliques     : Number(d.clicks || 0),
    }));
  } catch {
    return [];
  }
}

// Agrega dados diários filtrando por conjunto de IDs de campanha (null = todos)
function agregarDiariosPorCampanhas(diarios, campanhaIds) {
  const filtrado = campanhaIds ? diarios.filter(d => campanhaIds.has(d.campaignId)) : diarios;
  const porDia = {};
  for (const d of filtrado) {
    if (!porDia[d.data]) porDia[d.data] = { data: d.data, investimento: 0, impressoes: 0, cliques: 0 };
    porDia[d.data].investimento += d.investimento;
    porDia[d.data].impressoes  += d.impressoes;
    porDia[d.data].cliques     += d.cliques;
  }
  return Object.values(porDia).sort((a, b) => a.data.localeCompare(b.data));
}

// Buscar período anterior para cálculo de variação
async function fetchMetaInsightsPeriodoAnterior(dataInicio, dataFim) {
  try {
    const inicio = new Date(dataInicio);
    const fim = new Date(dataFim);
    const diffDias = Math.ceil((fim - inicio) / (1000 * 60 * 60 * 24));

    const fimAnterior = new Date(inicio);
    fimAnterior.setDate(fimAnterior.getDate() - 1);
    const inicioAnterior = new Date(fimAnterior);
    inicioAnterior.setDate(inicioAnterior.getDate() - diffDias);

    return await fetchMetaInsights(
      inicioAnterior.toISOString().split('T')[0],
      fimAnterior.toISOString().split('T')[0]
    );
  } catch {
    return null;
  }
}

async function fetchCampanhas(dataInicio, dataFim) {
  try {
    const insightsParam = `insights.time_range(${JSON.stringify({ since: dataInicio, until: dataFim })}){spend,impressions,clicks,cpm,cpc,ctr,actions}`;

    const params = new URLSearchParams({
      access_token   : CONFIG.META_TOKEN,
      fields         : `id,name,objective,${insightsParam}`,
      effective_status: JSON.stringify(['ACTIVE', 'PAUSED']),
      limit          : '100',
    });

    const resp = await fetch(`${META_BASE}/${CONFIG.AD_ACCOUNT_ID}/campaigns?${params}`);
    const json = await resp.json();
    if (json.error) throw new Error(json.error.message);

    return (json.data || [])
      .filter(c => c.insights?.data?.[0])
      .map(c => ({
        campanhaId   : c.id,
        campanhaNome : c.name,
        objetivo     : c.objective,
        objetivoLabel: traduzirObjetivo(c.objective),
        ...processarDadosMeta(c.insights.data[0]),
      }));
  } catch (err) {
    console.warn('fetchCampanhas falhou:', err.message);
    return [];
  }
}

function traduzirObjetivo(obj) {
  const map = {
    MESSAGES          : 'Mensagens',
    OUTCOME_TRAFFIC   : 'Tráfego',
    OUTCOME_ENGAGEMENT: 'Engajamento',
    OUTCOME_LEADS     : 'Leads',
    OUTCOME_SALES     : 'Vendas',
    OUTCOME_AWARENESS : 'Reconhecimento',
    PAGE_LIKES        : 'Curtidas',
    VIDEO_VIEWS       : 'Visualizações',
    REACH             : 'Alcance',
    LINK_CLICKS       : 'Cliques',
    CONVERSIONS       : 'Conversões',
  };
  return map[obj] || obj || 'Outro';
}

function agregarMetricasCampanhas(campanhas) {
  if (!campanhas || !campanhas.length) return null;
  const spend        = campanhas.reduce((s, c) => s + c.spend, 0);
  const impressions  = campanhas.reduce((s, c) => s + c.impressions, 0);
  const clicks       = campanhas.reduce((s, c) => s + c.clicks, 0);
  const conversas    = campanhas.reduce((s, c) => s + c.conversas, 0);
  const engajamentos = campanhas.reduce((s, c) => s + (c.engajamentos || 0), 0);
  const receita      = campanhas.reduce((s, c) => s + (c.receita || 0), 0);
  return {
    spend,
    impressions,
    clicks,
    cpm                 : impressions  > 0 ? (spend / impressions) * 1000 : 0,
    cpc                 : clicks       > 0 ? spend / clicks               : 0,
    ctr                 : impressions  > 0 ? (clicks / impressions) * 100  : 0,
    conversas,
    custoPorConversa    : conversas    > 0 ? spend / conversas            : 0,
    engajamentos,
    custoPorEngajamento : engajamentos > 0 ? spend / engajamentos         : 0,
    receita,
    roas                : spend        > 0 ? receita / spend              : 0,
  };
}

function processarDadosMeta(raw) {
  const conversas = raw.actions?.find(
    a => a.action_type === 'onsite_conversion.messaging_conversation_started_7d'
  )?.value || 0;

  const engajamentos = raw.actions?.find(
    a => a.action_type === 'post_engagement'
  )?.value || 0;

  const receita = raw.action_values?.find(
    a => a.action_type === 'offsite_conversion.fb_pixel_purchase'
  )?.value || 0;

  const spend = Number(raw.spend || 0);
  const conversasNum = Number(conversas);
  const engajamentosNum = Number(engajamentos);

  return {
    spend,
    impressions: Number(raw.impressions || 0),
    clicks: Number(raw.clicks || 0),
    cpm: Number(raw.cpm || 0),
    cpc: Number(raw.cpc || 0),
    ctr: Number(raw.ctr || 0),
    conversas: conversasNum,
    custoPorConversa: conversasNum > 0 ? spend / conversasNum : 0,
    engajamentos: engajamentosNum,
    custoPorEngajamento: engajamentosNum > 0 ? spend / engajamentosNum : 0,
    receita: Number(receita),
    roas: spend > 0 ? Number(receita) / spend : 0,
  };
}

// =====================================================
// CRIATIVOS ATIVOS
// =====================================================

let criativos_carregando = false;
let _criativosCache = { chave: null, dados: [] };

async function fetchCriativos(dataInicio, dataFim) {
  const chaveAtual = `${dataInicio}_${dataFim}`;

  // Cache hit: mesmo período já buscado — retorna sem nova chamada
  if (_criativosCache.chave === chaveAtual) {
    return _criativosCache.dados;
  }

  // Já em execução: aguarda 500ms e devolve o que tiver em cache
  if (criativos_carregando) {
    await new Promise(r => setTimeout(r, 500));
    return _criativosCache.dados;
  }

  criativos_carregando = true;
  try {
    const timeRange = JSON.stringify({ since: dataInicio, until: dataFim });
    const insightsField = `insights.time_range(${JSON.stringify({ since: dataInicio, until: dataFim })}){spend,impressions,clicks,cpm,cpc,ctr,actions}`;
    const fields = [
      'id',
      'campaign_id',
      'name',
      'creative{id,name,thumbnail_url,image_url,video_id,source_instagram_media_id,object_story_spec{video_data{video_id}}}',
      insightsField,
    ].join(',');

    const params = new URLSearchParams({
      fields,
      time_range: timeRange,
      filtering: JSON.stringify([
        { field: 'effective_status', operator: 'IN', value: ['ACTIVE'] },
      ]),
      limit: 50,
      access_token: CONFIG.META_TOKEN,
    });

    const resp = await fetch(`${META_BASE}/${CONFIG.AD_ACCOUNT_ID}/ads?${params}`);
    const json = await resp.json();
    if (json.error) throw new Error(json.error.message);

    const ads = (json.data || [])
      .map(ad => processarCriativo(ad))
      .filter(c => c !== null)
      .sort((a, b) => b.spend - a.spend);

    // Buscar URLs e dimensões dos vídeos via advideos
    const videoIds = ads.filter(a => a.videoId).map(a => a.videoId);
    const videoMap = await fetchVideoUrls(videoIds);
    for (const ad of ads) {
      if (ad.videoId && videoMap[ad.videoId]) {
        ad.videoUrl    = videoMap[ad.videoId].url;
        ad.videoWidth  = videoMap[ad.videoId].width;
        ad.videoHeight = videoMap[ad.videoId].height;
        ad.thumbnailHD = videoMap[ad.videoId].picture || ad.thumbnail;
      }
    }

    // Buscar permalinks dos posts impulsionados
    await fetchIgPermalinks(ads);

    // Salva no cache antes de retornar
    _criativosCache = { chave: chaveAtual, dados: ads };
    return ads;
  } catch (err) {
    console.warn('fetchCriativos falhou:', err.message);
    return [];
  } finally {
    criativos_carregando = false;
  }
}

async function fetchIgPermalinks(ads) {
  const boosted = ads.filter(a => a.igMediaId);
  if (!boosted.length) return;

  await Promise.all(boosted.map(async (ad) => {
    try {
      const params = new URLSearchParams({
        fields: 'permalink',
        access_token: CONFIG.META_TOKEN,
      });
      const resp = await fetch(`${META_BASE}/${ad.igMediaId}?${params}`);
      const json = await resp.json();
      if (json.permalink) ad.igPermalink = json.permalink;
    } catch {}
  }));
}

async function fetchVideoUrls(videoIds) {
  if (!videoIds.length) return {};
  try {
    const map = {};
    await Promise.all(videoIds.map(async (id) => {
      try {
        const params = new URLSearchParams({
          fields: 'source,format,picture',
          access_token: CONFIG.META_TOKEN,
        });
        const resp = await fetch(`${META_BASE}/${id}?${params}`);
        const json = await resp.json();
        const native = json.format?.find(f => f.filter === 'native')
          || json.format?.[json.format.length - 1];
        if (json.source) {
          map[id] = {
            url    : json.source,
            width  : native?.width   || 9,
            height : native?.height  || 16,
            picture: native?.picture || json.picture || null,
          };
        } else if (json.picture || native?.picture) {
          map[id] = {
            url    : null,
            width  : native?.width   || 9,
            height : native?.height  || 16,
            picture: native?.picture || json.picture,
          };
        }
      } catch {}
    }));
    return map;
  } catch {
    return {};
  }
}

function processarCriativo(ad) {
  const ins = ad.insights?.data?.[0] || {};
  const spend = Number(ins.spend || 0);
  const conversas = Number(
    ins.actions?.find(
      a => a.action_type === 'onsite_conversion.messaging_conversation_started_7d'
    )?.value || 0
  );

  const thumbnailUrl = ad.creative?.image_url || ad.creative?.thumbnail_url || '';
  const videoId = ad.creative?.object_story_spec?.video_data?.video_id ||
    ad.creative?.video_id || null;
  const temVideo = !!videoId;

  return {
    id           : ad.id,
    campaignId   : ad.campaign_id || null,
    nome         : ad.name || 'Sem nome',
    tipo         : temVideo ? 'Vídeo' : 'Imagem',
    impulsionado : !!ad.creative?.source_instagram_media_id,
    igMediaId    : ad.creative?.source_instagram_media_id || null,
    thumbnail    : thumbnailUrl,
    imageUrl     : (!temVideo && ad.creative?.image_url) ? ad.creative.image_url : null,
    videoId,
    spend,
    impressions : Number(ins.impressions || 0),
    clicks      : Number(ins.clicks || 0),
    cpm         : Number(ins.cpm || 0),
    cpc         : Number(ins.cpc || 0),
    ctr         : Number(ins.ctr || 0),
    conversas,
    custoPorConversa: conversas > 0 ? spend / conversas : 0,
  };
}

function renderizarCriativos(criativos) {
  const grid = document.getElementById('grid-criativos');
  if (!grid) return;

  if (!criativos || criativos.length === 0) {
    grid.innerHTML = `<p class="criativos-vazio">Nenhum criativo ativo encontrado no período.</p>`;
    return;
  }

  // Criar modal se não existir
  if (!document.getElementById('modal-criativo')) {
    const modal = document.createElement('div');
    modal.id = 'modal-criativo';
    modal.style.cssText = `
      display:none; position:fixed; inset:0; background:rgba(0,0,0,0.85);
      z-index:9999; align-items:center; justify-content:center;
    `;
    modal.innerHTML = `
      <div style="position:relative; max-width:90vw; max-height:90vh;">
        <button onclick="fecharModalCriativo()" style="
          position:absolute; top:-40px; right:0; background:none;
          border:none; color:#fff; font-size:28px; cursor:pointer; line-height:1;
        ">✕</button>
        <div id="modal-criativo-conteudo"></div>
      </div>
    `;
    modal.addEventListener('click', e => {
      if (e.target === modal) fecharModalCriativo();
    });
    document.body.appendChild(modal);
  }

  window.abrirModalCriativo = function(c) {
    const modal = document.getElementById('modal-criativo');
    const conteudo = document.getElementById('modal-criativo-conteudo');
    if (c.videoUrl) {
      const isVertical = (c.videoHeight || 16) > (c.videoWidth || 9);
      const w = isVertical ? 'min(380px, 90vw)' : 'min(720px, 90vw)';
      const h = isVertical ? 'min(674px, 85vh)' : 'min(405px, 85vh)';
      conteudo.innerHTML = `
        <video controls autoplay playsinline
          style="
            width: ${w};
            height: ${h};
            object-fit: contain;
            border-radius: 8px;
            display: block;
            background: #000;
          ">
          <source src="${c.videoUrl}" type="video/mp4">
        </video>`;
    } else if (c.tipo === 'Vídeo') {
      const thumb = c.thumbnailHD || c.thumbnail;
      conteudo.innerHTML = `
        <div style="text-align:center; color:#fff; padding:16px;">
          ${thumb ? `<img src="${thumb}" style="max-width:85vw; max-height:65vh; border-radius:8px; display:block; margin:0 auto 16px;">` : ''}
          <p style="font-size:13px; opacity:0.5; margin-bottom: 16px;">
            Prévia indisponível para posts impulsionados.
          </p>
          ${c.igPermalink ? `
            <a href="${c.igPermalink}" target="_blank" rel="noopener" style="
              display: inline-flex;
              align-items: center;
              gap: 8px;
              padding: 10px 20px;
              background: linear-gradient(135deg, #833ab4, #fd1d1d, #fcb045);
              color: #fff;
              border-radius: 8px;
              text-decoration: none;
              font-size: 14px;
              font-weight: 600;
            ">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" stroke-width="2">
                <rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect>
                <circle cx="12" cy="12" r="4"></circle>
                <circle cx="17.5" cy="6.5" r="1" fill="currentColor"></circle>
              </svg>
              Ver no Instagram
            </a>
          ` : ''}
        </div>`;
    } else {
      conteudo.innerHTML = `
        <img src="${c.imageUrl || c.thumbnail}" alt="${c.nome}"
          style="max-width:85vw; max-height:80vh; border-radius:8px; display:block;">`;
    }
    modal.style.display = 'flex';
  };

  window.fecharModalCriativo = function() {
    const modal = document.getElementById('modal-criativo');
    const conteudo = document.getElementById('modal-criativo-conteudo');
    conteudo.innerHTML = '';
    modal.style.display = 'none';
  };

  // Guardar criativos em variável global para o onclick acessar
  window._criativos = criativos;

  grid.innerHTML = criativos.map((c, i) => {
    const thumbSrc = c.thumbnailHD || c.imageUrl || c.thumbnail;
    const thumbHTML = thumbSrc
      ? `<img src="${thumbSrc}" alt="${c.nome}" class="criativo-thumb-img" loading="lazy" style="object-fit:contain; width:100%; height:100%;">`
      : `<div class="criativo-thumb-placeholder">
           ${c.tipo === 'Vídeo'
             ? `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`
             : `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`
           }
         </div>`;

    const playOverlay = (c.tipo === 'Vídeo' || c.thumbnail)
      ? `<div class="criativo-play-overlay">
           <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24"
             fill="white" stroke="white" stroke-width="1">
             <circle cx="12" cy="12" r="10" fill="rgba(0,0,0,0.5)" stroke="none"/>
             <polygon points="10 8 16 12 10 16 10 8" fill="white"/>
           </svg>
         </div>`
      : '';

    const metricas = [
      { l: 'Investimento',   v: formatBRL(c.spend)            },
      { l: 'Impressões',     v: formatNum(c.impressions)       },
      { l: 'Cliques',        v: formatNum(c.clicks)            },
      { l: 'CPM',            v: formatBRL(c.cpm)              },
      { l: 'CPC',            v: formatBRL(c.cpc)              },
      { l: 'CTR',            v: formatPct(c.ctr)              },
      { l: 'Conversas',      v: formatNum(c.conversas)         },
      { l: 'Custo/Conversa', v: c.conversas > 0 ? formatBRL(c.custoPorConversa) : '—' },
    ];

    const badgeClass = c.tipo === 'Vídeo' ? 'badge-roxo' : 'badge-azul';

    return `
      <div class="criativo-card" onclick="abrirModalCriativo(window._criativos[${i}])"
        style="cursor:pointer;">
        <div class="criativo-thumb" style="position:relative;">
          ${thumbHTML}
          ${playOverlay}
        </div>
        <div class="criativo-info">
          <div class="criativo-nome" title="${c.nome}">${c.nome}</div>
          <span class="badge ${badgeClass}">${c.tipo}</span>
          ${c.impulsionado ? `<span class="badge badge-ig" title="Post impulsionado pelo Instagram">⚡ Impulsionado</span>` : ''}
        </div>
        <div class="criativo-metricas">
          ${metricas.map(m => `
            <div class="criativo-metrica">
              <span class="criativo-metrica-label">${m.l}</span>
              <span class="criativo-metrica-valor">${m.v}</span>
            </div>
          `).join('')}
        </div>
      </div>`;
  }).join('');
}

// Renderizar aba de Tráfego
async function renderizarTrafego(dados, dataInicio, dataFim, roasCRM) {
  const container = document.getElementById('aba-trafego');

  if (!dados) {
    container.innerHTML = renderErro('Não foi possível carregar dados do Meta Ads.', 'fetchMetaInsights');
    return;
  }

  // Buscar variação do período anterior
  const anterior = await fetchMetaInsightsPeriodoAnterior(dataInicio, dataFim).catch(() => null);

  // Buscar campanhas com objetivos
  const todasCampanhas = await fetchCampanhas(dataInicio, dataFim);
  const objetivosUnicos = [...new Set(todasCampanhas.map(c => c.objetivo))];
  const temMultiplosObjetivos = objetivosUnicos.length > 1;

  // Estado do filtro de objetivo
  window._campanhasData = todasCampanhas;
  window._objetivoFiltro = 'todos';

  // Função para recalcular cards, gráfico e criativos quando filtro muda
  window.filtrarPorObjetivo = function(objetivo) {
    window._objetivoFiltro = objetivo;

    // Atualizar botões
    document.querySelectorAll('.btn-objetivo').forEach(btn => {
      btn.classList.toggle('ativo', btn.dataset.objetivo === objetivo);
    });

    // Campanhas do objetivo selecionado
    const campanhasFiltradas = objetivo === 'todos'
      ? window._campanhasData
      : window._campanhasData.filter(c => c.objetivo === objetivo);

    const dadosFiltrados = agregarMetricasCampanhas(campanhasFiltradas) || dados;

    // Rótulos adaptados ao objetivo
    const isEngajamento = objetivo === 'OUTCOME_ENGAGEMENT';
    const labelConversas = isEngajamento ? 'Resultados'          : 'Conversas Iniciadas';
    const labelCustoConv = isEngajamento ? 'Custo por Resultado' : 'Custo por Conversa';
    const valorConversas = isEngajamento ? dadosFiltrados.engajamentos : dadosFiltrados.conversas;
    const valorCustoConv = isEngajamento
      ? (dadosFiltrados.engajamentos > 0 ? formatBRL(dadosFiltrados.custoPorEngajamento) : '—')
      : (dadosFiltrados.conversas    > 0 ? formatBRL(dadosFiltrados.custoPorConversa)    : '—');

    // Atualizar cards de métricas
    const novoCards = [
      { label: 'Investimento',   valor: formatBRL(dadosFiltrados.spend),      icon: iconeDinheiro(), variacao: null, inversao: false },
      { label: 'Impressões',     valor: formatNum(dadosFiltrados.impressions), icon: iconeOlho(),     variacao: null, inversao: false },
      { label: 'Cliques no Link',valor: formatNum(dadosFiltrados.clicks),      icon: iconeCursor(),   variacao: null, inversao: false },
      { label: 'CPM',            valor: formatBRL(dadosFiltrados.cpm),         icon: iconeCPM(),      variacao: null, inversao: true  },
      { label: 'CPC',            valor: formatBRL(dadosFiltrados.cpc),         icon: iconeCPC(),      variacao: null, inversao: true  },
      { label: 'CTR',            valor: formatPct(dadosFiltrados.ctr),         icon: iconeCTR(),      variacao: null, inversao: false },
      { label: labelConversas,   valor: formatNum(valorConversas),             icon: iconeChat(),     variacao: null, inversao: false },
      { label: labelCustoConv,   valor: valorCustoConv,                       icon: iconeCusto(),    variacao: null, inversao: true  },
    ];
    const gridCards = document.getElementById('grid-cards-trafego');
    if (gridCards) gridCards.innerHTML = novoCards.map(c => renderCard(c)).join('');

    // Atualizar gráfico com dados diários filtrados por objetivo
    if (window._diariosCampanha?.length) {
      const ids = objetivo === 'todos' ? null : new Set(campanhasFiltradas.map(c => c.campanhaId));
      const diariosAgregados = agregarDiariosPorCampanhas(window._diariosCampanha, ids);
      if (diariosAgregados.length > 0) renderizarGraficoInvestimentoDiario(diariosAgregados);
    }

    // Atualizar criativos filtrados pela campanha
    if (window._criativosTodos) {
      if (objetivo === 'todos') {
        renderizarCriativos(window._criativosTodos);
      } else {
        const ids = new Set(campanhasFiltradas.map(c => c.campanhaId));
        renderizarCriativos(window._criativosTodos.filter(c => ids.has(c.campaignId)));
      }
    }
  };

  // Cards sem ROAS (ROAS usa card especial abaixo)
  const cards = [
    {
      label: 'Investimento', valor: formatBRL(dados.spend), icon: iconeDinheiro(),
      variacao: calcVariacao(dados.spend, anterior?.spend),
      inversao: false,
    },
    {
      label: 'Impressões', valor: formatNum(dados.impressions), icon: iconeOlho(),
      variacao: calcVariacao(dados.impressions, anterior?.impressions),
      inversao: false,
    },
    {
      label: 'Cliques no Link', valor: formatNum(dados.clicks), icon: iconeCursor(),
      variacao: calcVariacao(dados.clicks, anterior?.clicks),
      inversao: false,
    },
    {
      label: 'CPM', valor: formatBRL(dados.cpm), icon: iconeCPM(),
      variacao: calcVariacao(dados.cpm, anterior?.cpm),
      inversao: true,
    },
    {
      label: 'CPC', valor: formatBRL(dados.cpc), icon: iconeCPC(),
      variacao: calcVariacao(dados.cpc, anterior?.cpc),
      inversao: true,
    },
    {
      label: 'CTR', valor: formatPct(dados.ctr), icon: iconeCTR(),
      variacao: calcVariacao(dados.ctr, anterior?.ctr),
      inversao: false,
    },
    {
      label: 'Conversas Iniciadas', valor: formatNum(dados.conversas), icon: iconeChat(),
      variacao: calcVariacao(dados.conversas, anterior?.conversas),
      inversao: false,
    },
    {
      label: 'Custo por Conversa', valor: formatBRL(dados.custoPorConversa), icon: iconeCusto(),
      variacao: calcVariacao(dados.custoPorConversa, anterior?.custoPorConversa),
      inversao: true,
    },
  ];

  // Montar HTML dos filtros de objetivo (só se tiver mais de 1)
  const filtrosHTML = temMultiplosObjetivos ? `
    <div class="objetivos-filtro">
      <button class="btn-objetivo ativo" data-objetivo="todos"
        onclick="filtrarPorObjetivo('todos')">
        Todas as Campanhas
      </button>
      ${objetivosUnicos.map(obj => {
        const label = traduzirObjetivo(obj);
        const spend = formatBRL(todasCampanhas.filter(c => c.objetivo === obj).reduce((s,c) => s + c.spend, 0));
        return `<button class="btn-objetivo" data-objetivo="${obj}"
          onclick="filtrarPorObjetivo('${obj}')">
          ${label} <span class="objetivo-spend">${spend}</span>
        </button>`;
      }).join('')}
    </div>
  ` : '';

  container.innerHTML = `
    <div class="secao-titulo">
      <h2>Tráfego Pago — Meta Ads</h2>
      <span class="secao-sub">Dados do período selecionado</span>
    </div>
    ${filtrosHTML}
    <div class="grid-cards" id="grid-cards-trafego">
      ${cards.map(c => renderCard(c)).join('')}
    </div>
    <div class="grafico-wrapper">
      <h3>Investimento Diário</h3>
      <canvas id="grafico-investimento-diario"></canvas>
    </div>
    <div class="secao-titulo" style="margin-top:8px">
      <h2>Criativos Ativos</h2>
      <span class="secao-sub">Anúncios em veiculação · ordenados por investimento</span>
    </div>
    <div class="grid-criativos" id="grid-criativos">
      ${Array(3).fill('<div class="criativo-card skeleton"></div>').join('')}
    </div>
  `;

  // Gráfico: busca diários por campanha para suportar filtragem por objetivo
  fetchMetaInsightsDiariosCampanha(dataInicio, dataFim).then(diarios => {
    window._diariosCampanha = diarios;
    const agregados = agregarDiariosPorCampanhas(diarios, null);
    if (agregados.length > 0) renderizarGraficoInvestimentoDiario(agregados);
  });

  // Criativos: armazena globalmente para filtragem por objetivo
  fetchCriativos(dataInicio, dataFim).then(criativos => {
    window._criativosTodos = criativos;
    const objAtual = window._objetivoFiltro || 'todos';
    if (objAtual === 'todos') {
      renderizarCriativos(criativos);
    } else {
      const ids = new Set((window._campanhasData || [])
        .filter(c => c.objetivo === objAtual)
        .map(c => c.campanhaId));
      renderizarCriativos(criativos.filter(c => ids.has(c.campaignId)));
    }
  });
}
