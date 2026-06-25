// =====================================================
// Edge Function: instagram-snapshot
// Roda a cada hora via pg_cron e acumula métricas do Instagram
// =====================================================

const IG_BASE = 'https://graph.facebook.com/v21.0';

// Variáveis de ambiente — configuradas via: supabase secrets set NOME=valor
const INSTAGRAM_ID = Deno.env.get('INSTAGRAM_ID')!;
const META_TOKEN   = Deno.env.get('META_TOKEN')!;
const SUPABASE_URL = 'https://veuegzyhzoxjfedtvzjy.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZldWVnenloem94amZlZHR2emp5Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3OTM4MjY5OSwiZXhwIjoyMDk0OTU4Njk5fQ.oAIms8kGbRrYKIOHfPYMm5U2op0Z8bmucCq-3MEsriQ'; // service_role key

// Tipos
interface RegistroDia {
  total_seguidores   : number | null;
  total_seg_anterior : number | null;
  seguidores_novos   : number | null;
  seguidores_perdidos: number | null;
}

// Data local do Brasil (UTC-3)
function getDataLocalBR(): string {
  const agora = new Date();
  const offsetBR = -3 * 60; // UTC-3 em minutos
  const localTime = new Date(agora.getTime() + (offsetBR - agora.getTimezoneOffset()) * 60000);
  return localTime.toISOString().split('T')[0];
}

// 1. Buscar total de seguidores atual via Graph API
async function fetchSeguidoresAtual(): Promise<number | null> {
  try {
    const params = new URLSearchParams({
      fields: 'followers_count',
      access_token: META_TOKEN,
    });
    const resp = await fetch(`${IG_BASE}/${INSTAGRAM_ID}?${params}`);
    const json = await resp.json();
    if (json.error) {
      console.error('Instagram API erro:', json.error.message);
      return null;
    }
    return json.followers_count ?? null;
  } catch (err) {
    console.error('fetchSeguidoresAtual falhou:', err);
    return null;
  }
}

// 2. Buscar o registro de hoje no Supabase (todos os campos necessários)
async function buscarRegistroHoje(hoje: string): Promise<RegistroDia | null> {
  try {
    const url = `${SUPABASE_URL}/rest/v1/resfriar_metricas_instagram` +
      `?data=eq.${hoje}&select=total_seguidores,total_seg_anterior,seguidores_novos,seguidores_perdidos&limit=1`;
    const resp = await fetch(url, {
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
      },
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    return json?.[0] ?? null;
  } catch {
    return null;
  }
}

// 3. Salvar snapshot no Supabase via upsert (resolve conflito pela coluna `data`)
async function salvarSnapshot(hoje: string, dados: Record<string, unknown>): Promise<void> {
  const url = `${SUPABASE_URL}/rest/v1/resfriar_metricas_instagram?on_conflict=data`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': SUPABASE_KEY,
      'Authorization': `Bearer ${SUPABASE_KEY}`,
      'Prefer': 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({ data: hoje, ...dados }),
  });

  if (!resp.ok) {
    const err = await resp.text();
    throw new Error(`Supabase upsert falhou: ${resp.status} ${err}`);
  }
}

// Handler principal da Edge Function
Deno.serve(async (_req) => {
  try {
    const hoje = getDataLocalBR();
    console.log(`[instagram-snapshot] Rodando para ${hoje}`);

    // 1. Buscar total de seguidores atual
    const totalAtual = await fetchSeguidoresAtual();
    if (totalAtual === null) {
      return new Response(JSON.stringify({ error: 'Falha ao buscar seguidores' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 2. Buscar registro de hoje no Supabase
    const registroAtual = await buscarRegistroHoje(hoje);

    let novosGanhos   = 0;
    let novosPerdidos = 0;
    let acao: string;
    let dadosParaSalvar: Record<string, unknown>;

    if (registroAtual === null || registroAtual.total_seguidores === null) {
      // Primeiro snapshot do dia — salva total_seguidores inicial e zera acumuladores
      acao = 'primeiro_snapshot';
      dadosParaSalvar = {
        total_seguidores   : totalAtual,
        total_seg_anterior : totalAtual,
        seguidores_novos   : 0,
        seguidores_perdidos: 0,
      };
    } else {
      // Registro já existe — usar total_seg_anterior como base para o diff horário
      // total_seg_anterior = valor salvo na última execução (não o total_seguidores inicial)
      const base = registroAtual.total_seg_anterior ?? registroAtual.total_seguidores;
      const diff = totalAtual - base;

      if (diff === 0) {
        // Sem variação — não faz upsert, retorna ok
        console.log(`[instagram-snapshot] Sem variação para ${hoje}, total=${totalAtual}, base=${base}`);
        return new Response(JSON.stringify({ ok: true, hoje, totalAtual, base, diff: 0, acao: 'sem_variacao' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      acao = diff > 0 ? 'ganhos' : 'perdidos';
      novosGanhos   = diff > 0
        ? (registroAtual.seguidores_novos    || 0) + diff
        : (registroAtual.seguidores_novos    || 0);
      novosPerdidos = diff < 0
        ? (registroAtual.seguidores_perdidos || 0) + Math.abs(diff)
        : (registroAtual.seguidores_perdidos || 0);

      // NÃO atualiza total_seguidores (preserva o valor inicial do dia)
      // Atualiza total_seg_anterior para refletir o valor desta execução
      dadosParaSalvar = {
        total_seg_anterior : totalAtual,
        seguidores_novos   : novosGanhos,
        seguidores_perdidos: novosPerdidos,
      };
    }

    // 4. Fazer upsert
    await salvarSnapshot(hoje, dadosParaSalvar);

    const resultado = { hoje, totalAtual, ganhos: novosGanhos, perdidos: novosPerdidos, acao };
    console.log('[instagram-snapshot] Salvo:', resultado);

    return new Response(JSON.stringify({ ok: true, ...resultado }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('[instagram-snapshot] Erro:', err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
