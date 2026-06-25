// =====================================================
// AUTENTICAÇÃO — login, logout e controle de sessão
// =====================================================

function verificarSenha(senha) {
  if (senha === CONFIG.SENHA) {
    sessionStorage.setItem('dashboard_auth', 'true');
    sessionStorage.setItem('dashboard_login_time', Date.now());
    mostrarDashboard();
    inicializarDashboard();
  } else {
    mostrarErroLogin();
  }
}

function verificarSessao() {
  const auth = sessionStorage.getItem('dashboard_auth');
  const loginTime = sessionStorage.getItem('dashboard_login_time');
  const oitoHoras = 8 * 60 * 60 * 1000;

  if (auth === 'true' && (Date.now() - loginTime) < oitoHoras) {
    mostrarDashboard();
    inicializarDashboard();
  } else {
    sessionStorage.clear();
    mostrarLogin();
  }
}

function logout() {
  sessionStorage.clear();
  mostrarLogin();
}

function mostrarDashboard() {
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('dashboard').style.display = 'block';
}

function mostrarLogin() {
  document.getElementById('login-screen').style.display = 'flex';
  document.getElementById('dashboard').style.display = 'none';
}

function mostrarErroLogin() {
  const erro = document.getElementById('login-erro');
  const campo = document.getElementById('login-senha');
  erro.style.display = 'block';
  campo.classList.add('shake');
  setTimeout(() => campo.classList.remove('shake'), 500);
}

// Inicializar ao carregar a página
document.addEventListener('DOMContentLoaded', () => {
  // Setup do formulário de login
  const form = document.getElementById('login-form');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const senha = document.getElementById('login-senha').value;
      verificarSenha(senha);
    });
  }

  // Botão de logout
  const btnLogout = document.getElementById('btn-logout');
  if (btnLogout) {
    btnLogout.addEventListener('click', logout);
  }

  // Carregar foto de perfil antes do login
  carregarFotoPerfil();

  // Verificar sessão existente
  verificarSessao();
});
