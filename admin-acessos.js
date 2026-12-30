(function () {
  'use strict';

  const helpers = window.CRM_AUTH_HELPERS;
  const supabase = helpers ? helpers.createClient() : null;

  const adminAuthScreen = document.getElementById('adminAuthScreen');
  const adminAuthForm = document.getElementById('adminAuthForm');
  const adminLoginInput = document.getElementById('adminLoginInput');
  const adminPwdInput = document.getElementById('adminPwdInput');
  const btnAdminTogglePwd = document.getElementById('btnAdminTogglePwd');
  const adminAuthError = document.getElementById('adminAuthError');
  const adminHeader = document.getElementById('adminHeader');
  const adminMain = document.getElementById('adminMain');
  const adminWhoAmI = document.getElementById('adminWhoAmI');
  const btnAdminLogout = document.getElementById('btnAdminLogout');

  const createUserForm = document.getElementById('createUserForm');
  const newLogin = document.getElementById('newLogin');
  const newNome = document.getElementById('newNome');
  const newCodigo = document.getElementById('newCodigo');
  const newRole = document.getElementById('newRole');
  const newPassword = document.getElementById('newPassword');
  const createUserMsg = document.getElementById('createUserMsg');
  const usersTableBody = document.getElementById('usersTableBody');

  const resetPwdModal = document.getElementById('resetPwdModal');
  const resetPwdTitle = document.getElementById('resetPwdTitle');
  const resetPwdUserLabel = document.getElementById('resetPwdUserLabel');
  const resetPwdForm = document.getElementById('resetPwdForm');
  const resetPwdValue = document.getElementById('resetPwdValue');
  const btnCloseResetPwd = document.getElementById('btnCloseResetPwd');
  const btnCancelResetPwd = document.getElementById('btnCancelResetPwd');

  const toastContainer = document.getElementById('toastContainer');
  let resetTargetUserId = null;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function showToast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    toastContainer.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 260); }, 3200);
  }

  function showAuthError(msg) {
    adminAuthError.textContent = msg;
    adminAuthError.classList.add('visible');
  }

  async function callAdminFunction(payload) {
    const { data, error } = await supabase.functions.invoke('admin-users', { body: payload });
    if (error) throw new Error(error.message || 'Erro ao comunicar com o servidor.');
    if (data?.error) throw new Error(data.error);
    return data;
  }

  function showAdminPanel(profile) {
    adminAuthScreen.classList.add('hidden');
    adminHeader.classList.remove('hidden');
    adminMain.classList.remove('hidden');
    adminWhoAmI.textContent = `Logado como ${helpers.formatAuthorLabel(profile)} (${profile.login})`;
    loadUsers();
  }

  function showLoginScreen(errMsg = '') {
    adminHeader.classList.add('hidden');
    adminMain.classList.add('hidden');
    adminAuthScreen.classList.remove('hidden');
    if (errMsg) showAuthError(errMsg);
    else adminAuthError.classList.remove('visible');
  }

  async function verifyAdminSession() {
    if (!supabase) {
      showLoginScreen('Configure SUPABASE_URL e SUPABASE_ANON_KEY no arquivo supabase-config.js antes de usar.');
      return;
    }
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) { showLoginScreen(); return; }

    const { data: profile, error } = await supabase
      .from('perfis')
      .select('id, login, nome_exibicao, codigo_vendedor, role, ativo')
      .eq('id', session.user.id)
      .single();

    if (error || !profile || !profile.ativo || profile.role !== 'admin') {
      showLoginScreen('Acesso negado: esta página é exclusiva para administradores ativos.');
      return;
    }
    showAdminPanel(profile);
  }

  async function loadUsers() {
    usersTableBody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--text-muted);">Carregando digitadores...</td></tr>`;
    try {
      const res = await callAdminFunction({ action: 'list' });
      const users = res.users || [];
      if (!users.length) {
        usersTableBody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--text-muted);">Nenhum digitador cadastrado.</td></tr>`;
        return;
      }

      usersTableBody.innerHTML = users.map(u => {
        const authorLabel = helpers.formatAuthorLabel(u);
        const createdStr = u.created_at ? new Date(u.created_at).toLocaleDateString('pt-BR') : '—';
        const statusBadge = u.ativo
          ? `<span class="badge badge-aprovado">Ativo</span>`
          : `<span class="badge badge-recusado">Inativo</span>`;
        return `
          <tr>
            <td><strong>${escapeHtml(u.login)}</strong></td>
            <td>${escapeHtml(authorLabel)}</td>
            <td>
              <select class="admin-role-select" data-user-id="${escapeHtml(u.id)}">
                <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
                <option value="digitador" ${u.role === 'digitador' ? 'selected' : ''}>Digitador</option>
                <option value="leitura" ${u.role === 'leitura' ? 'selected' : ''}>Somente Leitura</option>
              </select>
            </td>
            <td>${statusBadge}</td>
            <td style="white-space:nowrap;">${escapeHtml(createdStr)}</td>
            <td style="text-align:right;white-space:nowrap;">
              <button type="button" class="btn" style="padding:5px 10px;font-size:0.78rem;" data-action="reset-pwd" data-user-id="${escapeHtml(u.id)}" data-label="${escapeHtml(authorLabel)}">Redefinir Senha</button>
              <button type="button" class="btn ${u.ativo ? 'btn-danger' : ''}" style="padding:5px 10px;font-size:0.78rem;margin-left:4px;" data-action="toggle-active" data-user-id="${escapeHtml(u.id)}" data-next-active="${u.ativo ? 'false' : 'true'}">${u.ativo ? 'Desativar' : 'Ativar'}</button>
            </td>
          </tr>
        `;
      }).join('');

      usersTableBody.querySelectorAll('.admin-role-select').forEach(sel => {
        sel.addEventListener('change', async () => {
          try {
            await callAdminFunction({ action: 'update', user_id: sel.dataset.userId, role: sel.value });
            showToast('Perfil atualizado com sucesso.', 'success');
          } catch (err) {
            showToast(err.message, 'error');
            loadUsers();
          }
        });
      });

      usersTableBody.querySelectorAll('[data-action="toggle-active"]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const nextActive = btn.dataset.nextActive === 'true';
          try {
            await callAdminFunction({ action: 'update', user_id: btn.dataset.userId, ativo: nextActive });
            showToast(nextActive ? 'Usuário reativado.' : 'Usuário desativado.', 'info');
            loadUsers();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });

      usersTableBody.querySelectorAll('[data-action="reset-pwd"]').forEach(btn => {
        btn.addEventListener('click', () => {
          resetTargetUserId = btn.dataset.userId;
          resetPwdTitle.textContent = 'Redefinir Senha';
          resetPwdUserLabel.textContent = `Definir nova senha para: ${btn.dataset.label}`;
          resetPwdValue.value = '';
          resetPwdModal.classList.add('open');
          setTimeout(() => resetPwdValue.focus(), 50);
        });
      });
    } catch (err) {
      usersTableBody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:24px;color:#B91C1C;">${escapeHtml(err.message)}</td></tr>`;
    }
  }

  btnAdminTogglePwd.addEventListener('click', () => {
    adminPwdInput.type = adminPwdInput.type === 'password' ? 'text' : 'password';
  });

  adminAuthForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (!supabase) { showAuthError('Configure supabase-config.js primeiro.'); return; }
    adminAuthError.classList.remove('visible');
    const email = helpers.loginToEmail(adminLoginInput.value);
    const password = adminPwdInput.value;
    if (!email || !password) return;

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      showAuthError('Login ou senha inválidos.');
      adminPwdInput.select();
      return;
    }
    adminPwdInput.value = '';
    verifyAdminSession();
  });

  btnAdminLogout.addEventListener('click', async () => {
    if (supabase) await supabase.auth.signOut();
    showLoginScreen();
  });

  createUserForm.addEventListener('submit', async e => {
    e.preventDefault();
    createUserMsg.classList.add('hidden');
    try {
      const payload = {
        action: 'create',
        login: newLogin.value.trim(),
        nome_exibicao: newNome.value.trim(),
        codigo_vendedor: newCodigo.value.trim().toUpperCase(),
        role: newRole.value,
        password: newPassword.value
      };
      await callAdminFunction(payload);
      showToast(`Digitador "${payload.login}" criado com sucesso!`, 'success');
      createUserForm.reset();
      loadUsers();
    } catch (err) {
      createUserMsg.textContent = '⚠ ' + err.message;
      createUserMsg.classList.remove('hidden');
      showToast(err.message, 'error');
    }
  });

  function closeResetModal() {
    resetTargetUserId = null;
    resetPwdValue.value = '';
    resetPwdModal.classList.remove('open');
  }
  btnCloseResetPwd.addEventListener('click', closeResetModal);
  btnCancelResetPwd.addEventListener('click', closeResetModal);
  resetPwdModal.addEventListener('click', e => { if (e.target === resetPwdModal) closeResetModal(); });

  resetPwdForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (!resetTargetUserId) return;
    try {
      await callAdminFunction({
        action: 'reset_password',
        user_id: resetTargetUserId,
        new_password: resetPwdValue.value
      });
      showToast('Senha redefinida com sucesso!', 'success');
      closeResetModal();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  verifyAdminSession();
})();
