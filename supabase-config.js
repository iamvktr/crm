/**
 * Configuração do Supabase — CRM Técnico Bela Tintas
 *
 * 1. Crie um projeto gratuito em https://supabase.com
 * 2. Vá em Project Settings -> API
 * 3. Cole abaixo a Project URL e a anon public key
 *    (NUNCA coloque a service_role key neste arquivo!)
 */
window.CRM_SUPABASE_CONFIG = {
  url: 'sb_publishable_fgQzn9DxU_rSm6N4VtWnqg_FsvP5D9P',
  anonKey: 'sb_secret_ZOu6AXOK4nvOt7YEj-5pBg_KTXOfq2G',
  syntheticEmailDomain: 'crm.belatintas.local',
};

window.CRM_AUTH_HELPERS = {
  normalizeLogin(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9._-]/g, '');
  },
  loginToEmail(login) {
    const clean = this.normalizeLogin(login);
    return clean ? `${clean}@${window.CRM_SUPABASE_CONFIG.syntheticEmailDomain}` : '';
  },
  formatAuthorLabel(profile) {
    if (!profile) return '';
    const nome = String(profile.nome_exibicao || profile.login || '').trim();
    const cod = String(profile.codigo_vendedor || '').trim();
    return cod ? `${nome} - ${cod}` : nome;
  },
  isConfigured() {
    const cfg = window.CRM_SUPABASE_CONFIG || {};
    return Boolean(
      cfg.url &&
      cfg.anonKey &&
      !cfg.url.includes('COLE_SUA_') &&
      !cfg.anonKey.includes('COLE_SUA_') &&
      window.supabase &&
      typeof window.supabase.createClient === 'function'
    );
  },
  createClient() {
    if (!this.isConfigured()) return null;
    if (!window._crmSupabaseClient) {
      window._crmSupabaseClient = window.supabase.createClient(
        window.CRM_SUPABASE_CONFIG.url,
        window.CRM_SUPABASE_CONFIG.anonKey,
        { auth: { persistSession: true, autoRefreshToken: true } }
      );
    }
    return window._crmSupabaseClient;
  }
};
