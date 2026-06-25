// =====================================================
// CHARTS — configuração e renderização dos gráficos
// =====================================================

// Defaults globais Chart.js
Chart.defaults.color = '#AAAAAA';
Chart.defaults.font.family = 'DM Sans, sans-serif';
Chart.defaults.borderColor = 'rgba(255, 255, 255, 0.06)';

const CHART_INSTANCES = {};

function destruirGrafico(id) {
  if (CHART_INSTANCES[id]) {
    CHART_INSTANCES[id].destroy();
    delete CHART_INSTANCES[id];
  }
}

// Gráfico de linha — Investimento diário Meta
function renderizarGraficoInvestimentoDiario(diarios) {
  destruirGrafico('investimento-diario');
  const canvas = document.getElementById('grafico-investimento-diario');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  CHART_INSTANCES['investimento-diario'] = new Chart(ctx, {
    type: 'line',
    data: {
      labels: diarios.map(d => formatarDataLabel(d.data)),
      datasets: [{
        label: 'Investimento (R$)',
        data: diarios.map(d => d.investimento),
        borderColor: '#FFB401',
        backgroundColor: 'rgba(255, 180, 1, 0.15)',
        fill: true,
        tension: 0.4,
        pointRadius: 4,
        pointHoverRadius: 6,
        pointBackgroundColor: '#FFB401',
      }],
    },
    options: opcoesGraficoLinha('Investimento Diário (R$)'),
  });
}

// Gráfico de linha dupla — Alcance e Visualizações Instagram
function renderizarGraficoInstagramDiario(diarios) {
  destruirGrafico('instagram-diario');
  const canvas = document.getElementById('grafico-instagram-diario');
  if (!canvas) return;

  const temViews = diarios.some(d => d.views > 0);

  const datasets = [
    {
      label: 'Alcance',
      data: diarios.map(d => d.reach),
      borderColor: '#FFB401',
      backgroundColor: 'rgba(255, 180, 1, 0.15)',
      fill: true,
      tension: 0.4,
      pointRadius: 3,
      pointHoverRadius: 5,
      pointBackgroundColor: '#FFB401',
    },
  ];

  // Só adiciona a série de Visualizações se houver dados reais
  if (temViews) {
    datasets.push({
      label: 'Visualizações',
      data: diarios.map(d => d.views),
      borderColor: '#94A3B8',
      backgroundColor: 'rgba(148, 163, 184, 0.15)',
      fill: true,
      tension: 0.4,
      pointRadius: 3,
      pointHoverRadius: 5,
      pointBackgroundColor: '#94A3B8',
    });
  }

  const ctx = canvas.getContext('2d');
  CHART_INSTANCES['instagram-diario'] = new Chart(ctx, {
    type: 'line',
    data: {
      labels: diarios.map(d => formatarDataLabel(d.data)),
      datasets,
    },
    options: opcoesGraficoLinha(temViews ? 'Alcance e Visualizações' : 'Alcance Diário'),
  });
}

// Gráfico de linha — Investimento vs Fechamentos (Visão Geral)
function renderizarGraficoGeralLinha(dadosMeta, dadosCRM) {
  destruirGrafico('geral-linha');
  const canvas = document.getElementById('grafico-geral-linha');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  const labels = dadosMeta.map(d => formatarDataLabel(d.data));

  CHART_INSTANCES['geral-linha'] = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Investimento (R$)',
          data: dadosMeta.map(d => d.investimento),
          borderColor: '#FFB401',
          backgroundColor: 'rgba(255, 180, 1, 0.15)',
          fill: true,
          tension: 0.4,
          yAxisID: 'y',
          pointRadius: 3,
          pointBackgroundColor: '#FFB401',
        },
        {
          label: 'Fechamentos',
          data: labels.map((_, i) => dadosCRM?.[i] || 0),
          borderColor: '#94A3B8',
          backgroundColor: 'rgba(148, 163, 184, 0.15)',
          fill: false,
          tension: 0.4,
          yAxisID: 'y1',
          pointRadius: 3,
          pointBackgroundColor: '#94A3B8',
        },
      ],
    },
    options: {
      ...opcoesGraficoLinha('Investimento vs Fechamentos'),
      scales: {
        x: {
          grid: { color: 'rgba(255, 255, 255, 0.06)' },
          ticks: { color: '#AAAAAA', font: { size: 11 } },
        },
        y: {
          type: 'linear',
          position: 'left',
          grid: { color: 'rgba(255, 255, 255, 0.06)' },
          ticks: {
            color: '#AAAAAA',
            callback: v => 'R$ ' + v.toLocaleString('pt-BR'),
          },
        },
        y1: {
          type: 'linear',
          position: 'right',
          grid: { drawOnChartArea: false },
          ticks: { color: '#AAAAAA' },
        },
      },
    },
  });
}

// Gráfico de barras — Custo por conversa semanal
function renderizarGraficoCustoConversa(semanas) {
  destruirGrafico('custo-conversa');
  const canvas = document.getElementById('grafico-custo-conversa');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  CHART_INSTANCES['custo-conversa'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: semanas.map(s => s.label),
      datasets: [{
        label: 'Custo por Conversa (R$)',
        data: semanas.map(s => s.custo),
        backgroundColor: 'rgba(255, 180, 1, 0.7)',
        borderColor: '#FFB401',
        borderWidth: 1,
        borderRadius: 6,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `R$ ${Number(ctx.raw).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: 'rgba(255, 255, 255, 0.06)' },
          ticks: { color: '#AAAAAA' },
        },
        y: {
          grid: { color: 'rgba(255, 255, 255, 0.06)' },
          ticks: {
            color: '#AAAAAA',
            callback: v => 'R$ ' + v.toLocaleString('pt-BR'),
          },
        },
      },
    },
  });
}

// Opções base para gráficos de linha
function opcoesGraficoLinha(titulo) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { intersect: false, mode: 'index' },
    plugins: {
      legend: {
        labels: { color: '#AAAAAA', font: { size: 12 }, usePointStyle: true },
      },
      tooltip: {
        backgroundColor: '#222222',
        borderColor: 'rgba(255, 180, 1, 0.3)',
        borderWidth: 1,
        titleColor: '#FFFFFF',
        bodyColor: '#AAAAAA',
      },
    },
    scales: {
      x: {
        grid: { color: 'rgba(255, 255, 255, 0.06)' },
        ticks: { color: '#AAAAAA', font: { size: 11 } },
      },
      y: {
        grid: { color: 'rgba(255, 255, 255, 0.06)' },
        ticks: { color: '#AAAAAA' },
      },
    },
  };
}

// Formatar data para label curto
function formatarDataLabel(dataStr) {
  if (!dataStr) return '';
  const [ano, mes, dia] = dataStr.split('-');
  return `${dia}/${mes}`;
}
