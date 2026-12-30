(function () {
  'use strict';

  /* =======================================================================
     CONEXÃO SUPABASE & AUTENTICAÇÃO POR DIGITADOR + SENHA INDIVIDUAL
  ======================================================================= */
  const authHelpers = window.CRM_AUTH_HELPERS || {
    normalizeLogin: s => String(s || '').trim().toLowerCase(),
    loginToEmail: s => `${String(s || '').trim().toLowerCase()}@crm.belatintas.local`,
    formatAuthorLabel: p => p ? (p.codigo_vendedor ? `${p.nome_exibicao} - ${p.codigo_vendedor}` : (p.nome_exibicao || p.login || '')) : '',
    isConfigured: () => false,
    createClient: () => null
  };
  const supabase = authHelpers.createClient();
  const isCloudMode = Boolean(supabase);

  let currentUser = null;
  let currentProfile = null;
  let userRole = null; // 'admin' | 'digitador' | 'leitura'

  function isAdmin() { return userRole === 'admin'; }
  function canEdit() { return userRole === 'admin' || userRole === 'digitador'; }
  function getCurrentAuthorLabel() { return authHelpers.formatAuthorLabel(currentProfile); }

  function recordToDbRow(item) {
    return {
      id: item.id,
      client_code: item.clientCode || '',
      client: item.client || '',
      contact_name: item.contactName || '',
      phone: item.phone || '',
      contact: item.contact || '',
      city: item.city || '',
      product: item.product || '',
      vendedor: item.vendedor || '',
      date: item.date || '',
      follow_up_date: item.followUpDate || '',
      value: Number(item.value) || 0,
      quote_number: item.quoteNumber || '',
      order_number: item.orderNumber || '',
      stage: item.stage || 'contato',
      visit_status: item.visitStatus || 'agendada',
      quote_status: item.quoteStatus || 'elaboracao',
      final_status: item.finalStatus || 'pendente',
      rejection_reason: item.rejectionReason || '',
      rejection_detail: item.rejectionDetail || '',
      notes: item.notes || '',
      history_log: Array.isArray(item.historyLog) ? item.historyLog : [],
      created_by: item.createdBy || (currentUser ? currentUser.id : null),
      created_by_label: item.createdByLabel || getCurrentAuthorLabel()
    };
  }

  function dbRowToRecord(row) {
    const norm = normalizeRecordStage({
      stage: row.stage,
      visitStatus: row.visit_status,
      quoteStatus: row.quote_status
    });
    return {
      id: row.id,
      clientCode: row.client_code || '',
      client: row.client || '',
      contactName: row.contact_name || '',
      phone: formatPhoneMask(row.phone || ''),
      contact: row.contact || buildContactDisplay(row.contact_name, row.phone),
      city: row.city || '',
      product: row.product || '',
      vendedor: row.vendedor || '',
      date: row.date || '',
      followUpDate: row.follow_up_date || '',
      value: Number(row.value) || 0,
      quoteNumber: row.quote_number || '',
      orderNumber: row.order_number || '',
      ...norm,
      finalStatus: ['aprovado', 'recusado', 'pendente'].includes(row.final_status) ? row.final_status : 'pendente',
      rejectionReason: row.rejection_reason || '',
      rejectionDetail: row.rejection_detail || '',
      notes: row.notes || '',
      historyLog: Array.isArray(row.history_log) ? row.history_log : [],
      createdBy: row.created_by || null,
      createdByLabel: row.created_by_label || '',
      createdAt: row.created_at || ''
    };
  }

  /* =======================================================================
     CONSTANTES & CONFIGURAÇÃO DAS 4 ETAPAS UNIFICADAS
  ======================================================================= */
  const STORAGE_KEY = 'crm_tecnico_orcamentos_v1';
  const BACKUP_KEY = 'crm_tecnico_last_backup_at';
  const AUTO_BACKUP_ENABLED_KEY = 'crm_tecnico_auto_backup_enabled';
  const AUTO_BACKUP_LAST_DATE_KEY = 'crm_tecnico_auto_backup_last_date';
  const AUTO_BACKUP_SNAPSHOTS_KEY = 'crm_tecnico_auto_snapshots_v1';
  const AUTO_BACKUP_HOUR = 17;
  const AUTO_BACKUP_MINUTE = 45;
  const MAX_INTERNAL_SNAPSHOTS = 7;
  let autoBackupTimerId = null;

  const STAGES = [
    { id: 'contato',   title: 'Contato com Cliente', subtitle: 'Primeiro retorno / triagem',       badgeClass: 'badge-contato' },
    { id: 'visitas',   title: 'Visitas',             subtitle: 'Agendada ↔ Concluída',             badgeClass: 'badge-visitas' },
    { id: 'orcamento', title: 'Orçamento',           subtitle: 'Em Elaboração ↔ Em Análise',       badgeClass: 'badge-orc-elaboracao' },
    { id: 'final',     title: 'Finalizado',          subtitle: 'Marque o resultado final',         badgeClass: 'badge-final' }
  ];

  const FIXED_SELLERS = ['Q02 - Artur', 'Q07 - Joziane', 'Q12 - Tatiana', 'R47 - Pâmela', 'U92 - Victor', 'V16 - Júlia'];

  const SEED_DATA = [
    {
      id: 'seed-1',
      client: 'Metalúrgica Cubatão Ltda.',
      contactName: 'Eng. Ricardo',
      phone: '(13) 99123-4567',
      contact: 'Eng. Ricardo — (13) 99123-4567',
      city: 'Cubatão',
      product: 'Adepoxi 53',
      vendedor: '',
      date: '2026-12-30',
      value: 42800,
      quoteNumber: '',
      orderNumber: '',
      stage: 'visitas',
      visitStatus: 'agendada',
      quoteStatus: 'elaboracao',
      finalStatus: 'pendente',
      notes: 'Visita técnica agendada para avaliar canaleta e piso da área de expedição (650 m²).'
    },
    {
      id: 'seed-2',
      client: 'Condomínio Logístico Alemoa',
      contactName: 'Síndico Roberto',
      phone: '(13) 98811-2233',
      contact: 'Síndico Roberto — (13) 98811-2233',
      city: 'Santos',
      product: 'Advance Pisocoat',
      vendedor: 'U92 - Victor',
      date: '2026-12-27',
      value: 68500,
      quoteNumber: 'ORC-1042',
      orderNumber: '',
      stage: 'orcamento',
      visitStatus: 'concluida',
      quoteStatus: 'analise',
      finalStatus: 'pendente',
      notes: 'Proposta enviada com especificação de preparo mecânico e duas demãos de acabamento. Aguardando aprovação da diretoria.'
    },
    {
      id: 'seed-3',
      client: 'Estaleiro São Vicente Mar',
      contactName: 'Carlos Eduardo',
      phone: '(13) 97744-8899',
      contact: 'Carlos Eduardo — (13) 97744-8899',
      city: 'São Vicente',
      product: 'Adpoly 772 DF HB',
      vendedor: 'Q02 - Artur',
      date: '2026-12-20',
      value: 95200,
      quoteNumber: 'ORC-1018',
      orderNumber: 'PED-8821',
      stage: 'final',
      visitStatus: 'concluida',
      quoteStatus: 'analise',
      finalStatus: 'aprovado',
      notes: 'Orçamento aprovado! Pedido de compra emitido para entrega na primeira quinzena de janeiro.'
    }
  ];

  /* =======================================================================
     MIGRAÇÃO AUTOMÁTICA DE DADOS ANTIGOS (6 -> 4 ETAPAS)
  ======================================================================= */
  function normalizeRecordStage(item) {
    let stage = item.stage || 'contato';
    let visitStatus = ['agendada', 'concluida'].includes(item.visitStatus) ? item.visitStatus : 'agendada';
    let quoteStatus = ['elaboracao', 'analise'].includes(item.quoteStatus) ? item.quoteStatus : 'elaboracao';

    if (stage === 'agendada') { stage = 'visitas'; visitStatus = 'agendada'; }
    else if (stage === 'concluida') { stage = 'visitas'; visitStatus = 'concluida'; }
    else if (stage === 'montagem') { stage = 'orcamento'; quoteStatus = 'elaboracao'; }
    else if (stage === 'enviado') { stage = 'orcamento'; quoteStatus = 'analise'; }

    if (!STAGES.some(s => s.id === stage)) stage = 'contato';
    return { stage, visitStatus, quoteStatus };
  }

  function getStageDisplayInfo(item) {
    if (item.stage === 'contato') return { label: 'Contato com Cliente', badgeClass: 'badge-contato', subClass: '' };
    if (item.stage === 'visitas') {
      return item.visitStatus === 'concluida'
        ? { label: 'Visita • Concluída', badgeClass: 'badge-visita-concluida', subClass: 'sub-concluida' }
        : { label: 'Visita • Agendada', badgeClass: 'badge-visita-agendada', subClass: 'sub-agendada' };
    }
    if (item.stage === 'orcamento') {
      return item.quoteStatus === 'analise'
        ? { label: 'Orçamento • Em Análise', badgeClass: 'badge-orc-analise', subClass: 'sub-analise' }
        : { label: 'Orçamento • Em Elaboração', badgeClass: 'badge-orc-elaboracao', subClass: 'sub-elaboracao' };
    }
    return { label: 'Finalizado', badgeClass: 'badge-final', subClass: '' };
  }

  /* =======================================================================
     ESTADO
  ======================================================================= */
  let records = [];
  let currentView = 'kanban';
  let currentFilter = 'todos';
  let searchQuery = '';
  let draggedCardId = null;
  let pendingDeleteId = null;

  let initialFormSnapshot = '';
  let productTags = [];
  let currentHistoryLog = [];

  /* =======================================================================
     ELEMENTOS DO DOM
  ======================================================================= */
  const authScreen = document.getElementById('authScreen');
  const authForm = document.getElementById('authForm');
  const authLogin = document.getElementById('authLogin');
  const authPassword = document.getElementById('authPassword');
  const btnManageAccess = document.getElementById('btnManageAccess');
  const authorInfoBanner = document.getElementById('authorInfoBanner');
  const authorInfoText = document.getElementById('authorInfoText');
  const authorConfirmGroup = document.getElementById('authorConfirmGroup');
  const authorConfirmWho = document.getElementById('authorConfirmWho');
  const fieldAuthorPassword = document.getElementById('fieldAuthorPassword');
  const authError = document.getElementById('authError');
  const btnTogglePwd = document.getElementById('btnTogglePwd');
  const appHeader = document.getElementById('appHeader');
  const appMain = document.getElementById('appMain');
  const roleBadge = document.getElementById('roleBadge');
  const btnLogout = document.getElementById('btnLogout');

  const kanbanBoard = document.getElementById('kanbanBoard');
  const kanbanView = document.getElementById('kanbanView');
  const tableView = document.getElementById('tableView');
  const tableBody = document.getElementById('tableBody');

  const btnViewKanban = document.getElementById('btnViewKanban');
  const btnViewTable = document.getElementById('btnViewTable');
  const btnNewCard = document.getElementById('btnNewCard');
  const fabNewCard = document.getElementById('fabNewCard');
  const btnExport = document.getElementById('btnExport');
  const btnImportTrigger = document.getElementById('btnImportTrigger');
  const importFileInput = document.getElementById('importFileInput');
  const btnPrint = document.getElementById('btnPrint');

  const searchInput = document.getElementById('searchInput');
  const filterPills = document.querySelectorAll('.filter-pill');

  const btnToggleHeaderMenu = document.getElementById('btnToggleHeaderMenu');
  const headerCollapsibleMenu = document.getElementById('headerCollapsibleMenu');
  const chartsPanel = document.getElementById('chartsPanel');
  const btnToggleCharts = document.getElementById('btnToggleCharts');
  const chartsToggleLabel = document.getElementById('chartsToggleLabel');
  const chartVolumeSvg = document.getElementById('chartVolumeSvg');
  const chartVolumeCenter = document.getElementById('chartVolumeCenter');
  const chartVolumeLegend = document.getElementById('chartVolumeLegend');
  const chartValuesSvg = document.getElementById('chartValuesSvg');
  const chartValuesCenter = document.getElementById('chartValuesCenter');
  const chartValuesLegend = document.getElementById('chartValuesLegend');
  const chartVolumeTooltip = document.getElementById('chartVolumeTooltip');
  const chartValuesTooltip = document.getElementById('chartValuesTooltip');
  const backupReminder = document.getElementById('backupReminder');
  const backupReminderText = document.getElementById('backupReminderText');
  const btnAutoBackupToggle = document.getElementById('btnAutoBackupToggle');
  const autoBackupToggleText = document.getElementById('autoBackupToggleText');
  const btnBackupHistory = document.getElementById('btnBackupHistory');
  const backupHistoryModalBackdrop = document.getElementById('backupHistoryModalBackdrop');
  const btnCloseBackupHistory = document.getElementById('btnCloseBackupHistory');
  const btnDoneBackupHistory = document.getElementById('btnDoneBackupHistory');
  const btnSaveSnapshotNow = document.getElementById('btnSaveSnapshotNow');
  const snapshotList = document.getElementById('snapshotList');
  const countTodos = document.getElementById('countTodos');
  const countAndamento = document.getElementById('countAndamento');
  const countAprovados = document.getElementById('countAprovados');
  const countRecusados = document.getElementById('countRecusados');

  // Modal de Formulário
  const cardModalBackdrop = document.getElementById('cardModalBackdrop');
  const modalTitle = document.getElementById('modalTitle');
  const readonlyNotice = document.getElementById('readonlyNotice');
  const cardForm = document.getElementById('cardForm');
  const fieldId = document.getElementById('fieldId');
  const fieldClientCode = document.getElementById('fieldClientCode');
const fieldClient = document.getElementById('fieldClient');
const clientCodeSuggestions = document.getElementById('clientCodeSuggestions');
const clientNameSuggestions = document.getElementById('clientNameSuggestions');
  const fieldContactName = document.getElementById('fieldContactName');
  const fieldPhone = document.getElementById('fieldPhone');
  const fieldCity = document.getElementById('fieldCity');
  const productTagsWrapper = document.getElementById('productTagsWrapper');
  const productTagsList = document.getElementById('productTagsList');
  const fieldProductInput = document.getElementById('fieldProductInput');
  const fieldProduct = document.getElementById('fieldProduct');
  const fVendedor = document.getElementById('fVendedor');
  const sellerManualRow = document.getElementById('sellerManualRow');
  const fVendedorCodigo = document.getElementById('fVendedorCodigo');
  const fVendedorNome = document.getElementById('fVendedorNome');
  const fieldDate = document.getElementById('fieldDate');
  const labelDateRequired = document.getElementById('labelDateRequired');
  const fieldFollowUpDate = document.getElementById('fieldFollowUpDate');
  const rejectionReasonGroup = document.getElementById('rejectionReasonGroup');
  const fieldRejectionReason = document.getElementById('fieldRejectionReason');
  const fieldRejectionDetail = document.getElementById('fieldRejectionDetail');
  const fieldHistoryInput = document.getElementById('fieldHistoryInput');
  const btnAddHistoryLog = document.getElementById('btnAddHistoryLog');
  const historyLogList = document.getElementById('historyLogList');
  const fieldValue = document.getElementById('fieldValue');
  const fieldQuoteNumber = document.getElementById('fieldQuoteNumber');
  const labelQuoteRequired = document.getElementById('labelQuoteRequired');
  const fieldOrderNumber = document.getElementById('fieldOrderNumber');
  const fieldStage = document.getElementById('fieldStage');
  const visitStatusGroup = document.getElementById('visitStatusGroup');
  const fieldVisitStatus = document.getElementById('fieldVisitStatus');
  const quoteStatusGroup = document.getElementById('quoteStatusGroup');
  const fieldQuoteStatus = document.getElementById('fieldQuoteStatus');
  const fieldFinalStatus = document.getElementById('fieldFinalStatus');
  const finalStatusGroup = document.getElementById('finalStatusGroup');
  const fieldNotes = document.getElementById('fieldNotes');
  const modalRuleAlert = document.getElementById('modalRuleAlert');
  const btnCancelModal = document.getElementById('btnCancelModal');
  const btnPrintCardModal = document.getElementById('btnPrintCardModal');

  // Modais auxiliares
  const unsavedModalBackdrop = document.getElementById('unsavedModalBackdrop');
  const btnCloseUnsaved = document.getElementById('btnCloseUnsaved');
  const btnStayModal = document.getElementById('btnStayModal');
  const btnDiscardChanges = document.getElementById('btnDiscardChanges');

  const confirmModalBackdrop = document.getElementById('confirmModalBackdrop');
  const confirmMessage = document.getElementById('confirmMessage');

  const singleCardPrintArea = document.getElementById('singleCardPrintArea');
  const allRecordsPrintArea = document.getElementById('allRecordsPrintArea');
  const chartsPrintArea = document.getElementById('chartsPrintArea');
  const btnPrintCharts = document.getElementById('btnPrintCharts');
  const toastContainer = document.getElementById('toastContainer');

  /* =======================================================================
     MÁSCARA DE TELEFONE & COMPATIBILIDADE DE CONTATO
  ======================================================================= */
  function formatPhoneMask(raw) {
    const digits = String(raw || '').replace(/\D/g, '').slice(0, 11);
    if (!digits) return '';
    if (digits.length <= 2) return `(${digits}`;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
  }

  function splitLegacyContact(item) {
    if (item.contactName !== undefined || item.phone !== undefined) {
      return {
        contactName: String(item.contactName || ''),
        phone: formatPhoneMask(item.phone || '')
      };
    }
    const raw = String(item.contact || '').trim();
    if (!raw) return { contactName: '', phone: '' };
    const sepIdx = raw.indexOf('—');
    if (sepIdx !== -1) {
      return {
        contactName: raw.slice(0, sepIdx).trim(),
        phone: formatPhoneMask(raw.slice(sepIdx + 1).trim())
      };
    }
    const matchPhone = raw.match(/(\(?\d{2}\)?\s?\d{4,5}-?\d{4})/);
    if (matchPhone) {
      const phone = formatPhoneMask(matchPhone[1]);
      const name = raw.replace(matchPhone[0], '').replace(/[-—|]+$/g, '').trim();
      return { contactName: name, phone };
    }
    return { contactName: raw, phone: '' };
  }

  function buildContactDisplay(name, phone) {
    const n = String(name || '').trim();
    const p = String(phone || '').trim();
    if (n && p) return `${n} — ${p}`;
    return n || p || '';
  }

  /* =======================================================================
     TAGS DE PRODUTO
  ======================================================================= */
  function syncProductHiddenInput() { fieldProduct.value = productTags.join(', '); }
  function renderProductTags() {
    const readOnly = !canEdit();
    productTagsWrapper.classList.toggle('disabled', readOnly);
    fieldProductInput.disabled = readOnly;
    productTagsList.innerHTML = productTags.map((tag, idx) => `
      <span class="keyword-tag">
        <span>${escapeHtml(tag)}</span>
        ${readOnly ? '' : `<button type="button" data-remove-idx="${idx}" title="Remover ${escapeHtml(tag)}" aria-label="Remover">×</button>`}
      </span>
    `).join('');
    if (!readOnly) {
      productTagsList.querySelectorAll('button[data-remove-idx]').forEach(btn => {
        btn.addEventListener('click', e => {
          e.stopPropagation();
          productTags.splice(Number(btn.dataset.removeIdx), 1);
          syncProductHiddenInput();
          renderProductTags();
        });
      });
    }
  }
  function addProductTagFromText(text) {
    if (!canEdit()) return;
    const parts = String(text || '').split(',').map(s => s.trim()).filter(Boolean);
    let added = false;
    parts.forEach(part => {
      if (!productTags.some(t => t.toLowerCase() === part.toLowerCase())) {
        productTags.push(part);
        added = true;
      }
    });
    if (added) { syncProductHiddenInput(); renderProductTags(); }
  }
  function setProductTagsFromString(str) {
    productTags = String(str || '').split(',').map(s => s.trim()).filter(Boolean);
    fieldProductInput.value = '';
    syncProductHiddenInput();
    renderProductTags();
  }
  function commitPendingProductInput() {
    const pending = fieldProductInput.value.trim();
    if (pending) { addProductTagFromText(pending); fieldProductInput.value = ''; }
  }

  /* =======================================================================
     ALTERAÇÕES NÃO SALVAS
  ======================================================================= */
  function getFormSnapshot() {
    const currentPending = fieldProductInput.value.trim();
    const combinedProducts = productTags.slice();
    if (currentPending) combinedProducts.push(currentPending);
    return JSON.stringify({
      id: fieldId.value,
      clientCode: fieldClientCode.value.trim(),
        client: fieldClient.value.trim(),
      contactName: fieldContactName.value.trim(),
      phone: fieldPhone.value.trim(),
      city: fieldCity.value.trim(),
      products: combinedProducts.join(', '),
      vendedor: fVendedor.value,
      vendedorCodigo: fVendedorCodigo.value.trim(),
      vendedorNome: fVendedorNome.value.trim(),
      date: fieldDate.value,
      followUpDate: fieldFollowUpDate.value,
      value: fieldValue.value.trim(),
      quoteNumber: fieldQuoteNumber.value.trim(),
      orderNumber: fieldOrderNumber.value.trim(),
      stage: fieldStage.value,
      visitStatus: fieldVisitStatus.value,
      quoteStatus: fieldQuoteStatus.value,
      finalStatus: fieldFinalStatus.value,
      rejectionReason: fieldRejectionReason.value,
      rejectionDetail: fieldRejectionDetail.value.trim(),
      notes: fieldNotes.value.trim(),
      historyLog: currentHistoryLog
    });
  }
  function hasUnsavedChanges() {
    if (!canEdit()) return false;
    return getFormSnapshot() !== initialFormSnapshot;
  }
  function requestCloseCardModal() {
    if (hasUnsavedChanges()) { unsavedModalBackdrop.classList.add('open'); return; }
    forceCloseCardModal();
  }
  function forceCloseCardModal() {
    unsavedModalBackdrop.classList.remove('open');
    clearModalAlerts();
    hideAllAutocomplete();
    cardModalBackdrop.classList.remove('open');
  }

  /* =======================================================================
     IMPRESSÃO (INDIVIDUAL, LISTA COMPLETA E GRÁFICOS)
  ======================================================================= */
  function printSingleRecord(dataObj) {
    if (!dataObj) return;
    const stageInfo = getStageDisplayInfo(dataObj);
    const statusLabel = dataObj.stage === 'final'
      ? (dataObj.finalStatus === 'aprovado' ? 'Aprovado' : dataObj.finalStatus === 'recusado' ? 'Recusado' : 'Pendente')
      : 'Em andamento';
    const tags = String(dataObj.product || '').split(',').map(s => s.trim()).filter(Boolean);
    const contactInfo = splitLegacyContact(dataObj);
    const printedAt = new Date().toLocaleString('pt-BR');

    singleCardPrintArea.innerHTML = `
      <div class="print-doc-header">
        <div>
          <div class="print-doc-title">Ficha de Atendimento Técnico</div>
          <div class="print-doc-sub">Bela Tintas — CRM Técnico | Orçamentos &amp; Visitas</div>
        </div>
        <div class="print-doc-meta">Emitido em: ${escapeHtml(printedAt)}<br />ID: ${escapeHtml(dataObj.id || 'Novo')}</div>
      </div>
      <div class="print-grid">
        <div class="print-field"><div class="print-label">Código do Cliente</div><div class="print-val">${escapeHtml(dataObj.clientCode || '—')}</div></div>
            <div class="print-field"><div class="print-label">Cliente / Empresa</div><div class="print-val" style="font-size:1.05rem;font-weight:800;">${escapeHtml(dataObj.client || '—')}</div></div>
        <div class="print-field"><div class="print-label">Nome do Contato</div><div class="print-val">${escapeHtml(contactInfo.contactName || '—')}</div></div>
        <div class="print-field"><div class="print-label">Telefone</div><div class="print-val">${escapeHtml(contactInfo.phone || '—')}</div></div>
        <div class="print-field"><div class="print-label">Cidade</div><div class="print-val">${escapeHtml(dataObj.city || '—')}</div></div>
        <div class="print-field"><div class="print-label">Vendedor</div><div class="print-val">${escapeHtml(dataObj.vendedor || '—')}</div></div>
        <div class="print-field full"><div class="print-label">Produto / Linha Sugerida</div>${tags.length ? `<div class="print-tags">${tags.map(t => `<span class="print-tag">${escapeHtml(t)}</span>`).join('')}</div>` : `<div class="print-val">—</div>`}</div>
        <div class="print-field"><div class="print-label">Data da Visita / Retorno</div><div class="print-val">${escapeHtml(formatDateBR(dataObj.date))}</div></div>
        <div class="print-field"><div class="print-label">Valor Estimado</div><div class="print-val">${Number(dataObj.value) > 0 ? escapeHtml(formatCurrency(dataObj.value)) : '—'}</div></div>
        <div class="print-field"><div class="print-label">N° do Orçamento</div><div class="print-val">${escapeHtml(dataObj.quoteNumber || '—')}</div></div>
        <div class="print-field"><div class="print-label">N° do Pedido</div><div class="print-val">${escapeHtml(dataObj.orderNumber || '—')}</div></div>
        <div class="print-field"><div class="print-label">Etapa Atual</div><div class="print-val">${escapeHtml(stageInfo.label)}</div></div>
        <div class="print-field"><div class="print-label">Status Final</div><div class="print-val">${escapeHtml(statusLabel)}</div></div>
        <div class="print-field full"><div class="print-label">Autor / Digitador Original</div><div class="print-val">${escapeHtml(dataObj.createdByLabel ? 'Atendimento gerado por ' + dataObj.createdByLabel : '—')}</div></div>
        <div class="print-field full"><div class="print-label">Observações Técnicas</div><div class="print-val">${escapeHtml(dataObj.notes || 'Sem observações registradas.')}</div></div>
      </div>
      <div class="print-doc-footer"><span>Documento gerado offline pelo CRM Técnico — Bela Tintas</span><span>${escapeHtml(dataObj.client || '')}</span></div>
    `;
    document.body.classList.add('printing-single-card');
    const cleanup = () => { document.body.classList.remove('printing-single-card'); window.removeEventListener('afterprint', cleanup); };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(() => document.body.classList.remove('printing-single-card'), 800);
  }

  function printAllRecordsList() {
    const printedAt = new Date().toLocaleString('pt-BR');
    const totalRecords = records.length;
    const totalValue = records.reduce((sum, r) => sum + (Number(r.value) || 0), 0);
    const approvedCount = records.filter(r => r.stage === 'final' && r.finalStatus === 'aprovado').length;
    const rejectedCount = records.filter(r => r.stage === 'final' && r.finalStatus === 'recusado').length;
    const openCount = records.filter(r => r.stage !== 'final').length;

    const stageOrder = new Map(STAGES.map((s, i) => [s.id, i]));
    const sortedRecords = records.slice().sort((a, b) => (stageOrder.get(a.stage) ?? 99) - (stageOrder.get(b.stage) ?? 99));

    const cardsHtml = sortedRecords.length === 0
      ? `<div class="print-list-card"><div class="print-list-item-val">Nenhum atendimento cadastrado.</div></div>`
      : sortedRecords.map((item, idx) => {
          const stageInfo = getStageDisplayInfo(item);
          const stageIdx = (stageOrder.get(item.stage) ?? 0) + 1;
          const statusLabel = item.stage === 'final'
            ? (item.finalStatus === 'aprovado' ? '✓ Aprovado' : item.finalStatus === 'recusado' ? '✕ Recusado' : 'Pendente')
            : 'Em andamento';
          const statusCls = item.stage === 'final' && (item.finalStatus === 'aprovado' || item.finalStatus === 'recusado') ? `status-${item.finalStatus}` : stageInfo.subClass;
          const badgeStatusCls = item.stage === 'final' && (item.finalStatus === 'aprovado' || item.finalStatus === 'recusado') ? item.finalStatus : '';
          const contactInfo = splitLegacyContact(item);
          const contactDisplay = buildContactDisplay(contactInfo.contactName, contactInfo.phone) || '—';
          const tags = String(item.product || '').split(',').map(s => s.trim()).filter(Boolean);

          return `
            <article class="print-list-card ${statusCls}">
              <div class="print-list-card-header">
                <div class="print-list-client">${idx + 1}. ${item.clientCode ? `[${escapeHtml(item.clientCode)}] ` : ''}${escapeHtml(item.client || 'Sem nome')}</div>
                <div class="print-list-badges">
                  <span class="print-list-badge">Etapa ${stageIdx}: ${escapeHtml(stageInfo.label)}</span>
                  <span class="print-list-badge ${badgeStatusCls}">${escapeHtml(statusLabel)}</span>
                </div>
              </div>
              <div class="print-list-grid">
                <div class="print-list-item"><div class="print-list-item-label">Contato</div><div class="print-list-item-val">${escapeHtml(contactDisplay)}</div></div>
                <div class="print-list-item"><div class="print-list-item-label">Cidade</div><div class="print-list-item-val">${escapeHtml(item.city || '—')}</div></div>
                <div class="print-list-item"><div class="print-list-item-label">Vendedor</div><div class="print-list-item-val">${escapeHtml(item.vendedor || '—')}</div></div>
                <div class="print-list-item"><div class="print-list-item-label">Data da Visita / Retorno</div><div class="print-list-item-val">${escapeHtml(formatDateBR(item.date))}</div></div>
                <div class="print-list-item"><div class="print-list-item-label">Valor Estimado</div><div class="print-list-item-val">${Number(item.value) > 0 ? escapeHtml(formatCurrency(item.value)) : '—'}</div></div>
                <div class="print-list-item"><div class="print-list-item-label">Orçamento / Pedido</div><div class="print-list-item-val">Orç: ${escapeHtml(item.quoteNumber || '—')} | Ped: ${escapeHtml(item.orderNumber || '—')}</div></div>
                <div class="print-list-item full"><div class="print-list-item-label">Produto / Linha Sugerida</div>${tags.length ? `<div class="print-tags">${tags.map(t => `<span class="print-tag">${escapeHtml(t)}</span>`).join('')}</div>` : `<div class="print-list-item-val">—</div>`}</div>
                <div class="print-list-item full"><div class="print-list-item-label">Autor / Digitador Original</div><div class="print-list-item-val">${escapeHtml(item.createdByLabel ? 'Atendimento gerado por ' + item.createdByLabel : '—')}</div></div>
                <div class="print-list-item full"><div class="print-list-item-label">Observações Técnicas</div><div class="print-list-item-val">${escapeHtml(item.notes || 'Sem observações registradas.')}</div></div>
              </div>
            </article>
          `;
        }).join('');

    allRecordsPrintArea.innerHTML = `
      <div class="print-doc-header">
        <div><div class="print-doc-title">Relatório Completo de Atendimentos</div><div class="print-doc-sub">Bela Tintas — CRM Técnico | Todos os Estágios</div></div>
        <div class="print-doc-meta">Emitido em: ${escapeHtml(printedAt)}<br />Total de registros: ${totalRecords}</div>
      </div>
      <div class="print-list-summary">
        <span>Em andamento: <strong>${openCount}</strong></span>
        <span>Aprovados: <strong>${approvedCount}</strong></span>
        <span>Recusados: <strong>${rejectedCount}</strong></span>
        <span>Valor total listado: <strong>${escapeHtml(formatCurrency(totalValue))}</strong></span>
      </div>
      ${cardsHtml}
      <div class="print-doc-footer"><span>Documento gerado offline pelo CRM Técnico — Bela Tintas</span><span>Total: ${totalRecords} atendimento(s)</span></div>
    `;
    document.body.classList.add('printing-list');
    const cleanup = () => { document.body.classList.remove('printing-list'); window.removeEventListener('afterprint', cleanup); };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(() => document.body.classList.remove('printing-list'), 800);
  }

  function printChartsOnly() {
    updateKPIs();
    const printedAt = new Date().toLocaleString('pt-BR');
    const chartsGridEl = chartsPanel.querySelector('.charts-grid');
    const clonedGridHtml = chartsGridEl ? chartsGridEl.outerHTML : '';
    chartsPrintArea.innerHTML = `
      <div class="print-doc-header">
        <div><div class="print-doc-title">Indicadores e Gráficos</div><div class="print-doc-sub">Bela Tintas — CRM Técnico | Orçamentos &amp; Visitas</div></div>
        <div class="print-doc-meta">Emitido em: ${escapeHtml(printedAt)}<br />Base: ${records.length} atendimento(s)</div>
      </div>
      <div class="print-charts-grid">${clonedGridHtml ? clonedGridHtml.replace('class="charts-grid"', 'style="display:contents;"') : ''}</div>
      <div class="print-doc-footer"><span>Documento gerado offline pelo CRM Técnico — Bela Tintas</span><span>Relatório de Indicadores</span></div>
    `;
    document.body.classList.add('printing-charts');
    const cleanup = () => { document.body.classList.remove('printing-charts'); window.removeEventListener('afterprint', cleanup); };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(() => document.body.classList.remove('printing-charts'), 800);
  }

  /* =======================================================================
     CONTROLE DE ACESSO E SESSÃO
  ======================================================================= */
  function applyRoleUI() {
    const authorLabel = getCurrentAuthorLabel();
    if (btnManageAccess) btnManageAccess.classList.toggle('hidden', !isAdmin());
    if (userRole === 'admin') {
      document.body.classList.remove('mode-readonly');
      roleBadge.textContent = authorLabel ? `Admin • ${authorLabel}` : 'Admin';
      roleBadge.className = 'role-badge admin';
      roleBadge.title = 'Acesso completo (criação, edição, exclusão e gestão de acessos)';
    } else if (userRole === 'digitador') {
      document.body.classList.remove('mode-readonly');
      roleBadge.textContent = authorLabel ? `Digitador • ${authorLabel}` : 'Digitador';
      roleBadge.className = 'role-badge digitador';
      roleBadge.title = 'Permissão para criar e editar atendimentos';
    } else {
      document.body.classList.add('mode-readonly');
      roleBadge.textContent = authorLabel ? `Leitura • ${authorLabel}` : 'Somente Leitura';
      roleBadge.className = 'role-badge guest';
      roleBadge.title = 'Visualização apenas (inserção e alteração bloqueadas)';
    }
  }
  async function unlockApp(role, user = null, profile = null) {
    userRole = role;
    currentUser = user;
    currentProfile = profile;
    authError.classList.remove('visible');
    authPassword.value = '';
    authScreen.classList.add('hidden');
    appHeader.classList.remove('hidden');
    appMain.classList.remove('hidden');
    applyRoleUI();
    await loadData();
    await loadClientsFromCloud();
    renderAll();
    updateAutoBackupUI();
    const helloName = getCurrentAuthorLabel() || role;
    showToast(`Bem-vindo(a), ${helloName}!`, role === 'leitura' ? 'info' : 'success');
    if (isAdmin()) { checkAndRunAutoBackup('login'); startAutoBackupTimer(); }
  }
  async function lockApp() {
    stopAutoBackupTimer();
    if (isCloudMode) {
      try { await supabase.auth.signOut(); } catch (_) {}
    }
    userRole = null;
    currentUser = null;
    currentProfile = null;
    if (backupHistoryModalBackdrop) backupHistoryModalBackdrop.classList.remove('open');
    forceCloseCardModal();
    closeConfirmModal();
    appHeader.classList.add('hidden');
    appMain.classList.add('hidden');
    authScreen.classList.remove('hidden');
    authPassword.value = '';
    authError.classList.remove('visible');
    setTimeout(() => authLogin.focus(), 60);
  }
  btnTogglePwd.addEventListener('click', () => {
    const isPwd = authPassword.type === 'password';
    authPassword.type = isPwd ? 'text' : 'password';
    btnTogglePwd.title = isPwd ? 'Ocultar senha' : 'Mostrar senha';
  });
  authForm.addEventListener('submit', async e => {
    e.preventDefault();
    const login = authLogin.value.trim();
    const pwd = authPassword.value;
    if (!login || !pwd) return;
    if (!isCloudMode) {
      authError.textContent = 'Configure supabase-config.js com sua Project URL e anon key para ativar o login online.';
      authError.classList.add('visible');
      return;
    }
    const email = authHelpers.loginToEmail(login);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: pwd });
    if (error || !data?.user) {
      authError.textContent = 'Digitador ou senha incorretos. Tente novamente.';
      authError.classList.add('visible');
      authPassword.select();
      return;
    }
    const { data: profile, error: profErr } = await supabase
      .from('perfis')
      .select('id, login, nome_exibicao, codigo_vendedor, role, ativo')
      .eq('id', data.user.id)
      .single();

    if (profErr || !profile || !profile.ativo) {
      await supabase.auth.signOut();
      authError.textContent = 'Este digitador está inativo ou sem perfil configurado. Fale com o Administrador.';
      authError.classList.add('visible');
      return;
    }
    await unlockApp(profile.role, data.user, profile);
  });
  btnLogout.addEventListener('click', lockApp);

  // Restaura sessão automaticamente se já estiver logado neste navegador
  (async function tryRestoreSession() {
    if (!isCloudMode) return;
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const { data: profile } = await supabase
      .from('perfis')
      .select('id, login, nome_exibicao, codigo_vendedor, role, ativo')
      .eq('id', session.user.id)
      .single();
    if (profile && profile.ativo) {
      await unlockApp(profile.role, session.user, profile);
    }
  })();

  /* =======================================================================
     UTILITÁRIOS
  ======================================================================= */
  function formatCurrency(val) {
    const num = Number(val) || 0;
    return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  function formatCurrencyMask(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return 'R$ 0,00';
    return (Number(digits) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  function parseCurrencyMask(str) {
    const digits = String(str || '').replace(/\D/g, '');
    return digits ? Number(digits) / 100 : 0;
  }
  function formatCompactCurrency(val) {
    const num = Number(val) || 0;
    if (num >= 1000000) return 'R$ ' + (num / 1000000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'M';
    if (num >= 1000) return 'R$ ' + (num / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'k';
    return formatCurrency(num);
  }
  function formatDateBR(dateStr) {
    if (!dateStr) return '—';
    const parts = dateStr.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateStr;
  }
  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function generateId() { return 'crm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7); }
  function closeHeaderMenu() {
    headerCollapsibleMenu.classList.remove('open');
    btnToggleHeaderMenu.classList.remove('open');
    btnToggleHeaderMenu.setAttribute('aria-expanded', 'false');
    headerCollapsibleMenu.setAttribute('aria-hidden', 'true');
  }
  function getDateUrgency(item) {
    const dateStr = item.date;
    const isPendingVisit = item.stage === 'visitas' && item.visitStatus === 'agendada';
    const isPendingQuote = item.stage === 'orcamento' && item.quoteStatus === 'analise';
    if (!dateStr || (!isPendingVisit && !isPendingQuote)) return null;
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3) return null;
    const target = new Date(parts[0], parts[1] - 1, parts[2]);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((target - today) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) return { cls: 'overdue', label: diffDays === -1 ? 'Ontem (atrasado)' : `${Math.abs(diffDays)}d atrasado` };
    if (diffDays === 0) return { cls: 'soon', label: 'Hoje' };
    if (diffDays === 1) return { cls: 'soon', label: 'Amanhã' };
    return null;
  }
  function extractPhoneDigits(contactStr) {
    if (!contactStr) return '';
    const digits = String(contactStr).replace(/\D/g, '');
    return digits.length >= 10 ? digits : '';
  }
  function getContactQuickLinksHtml(contactStr) {
    const digits = extractPhoneDigits(contactStr);
    if (!digits) return '';
    const waDigits = digits.startsWith('55') ? digits : '55' + digits;
    return `
      <span class="contact-quick-actions" onclick="event.stopPropagation();">
        <a class="contact-action-link whatsapp" href="https://wa.me/${waDigits}" target="_blank" rel="noopener noreferrer" title="Abrir conversa no WhatsApp" aria-label="Abrir WhatsApp">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2zm0 18.15c-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.26 8.26 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c.01 4.54-3.68 8.23-8.22 8.23zm4.52-6.16c-.25-.12-1.47-.72-1.7-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.24-1.47-1.38-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.23.25-.87.85-.87 2.07s.89 2.4 1.01 2.57c.12.17 1.75 2.67 4.24 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.23-.17-.48-.29z"/></svg>
        </a>
        <a class="contact-action-link phone" href="tel:${digits}" title="Ligar para este número" aria-label="Ligar">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
        </a>
      </span>
    `;
  }
  function updateBackupReminder() {
    try {
      const raw = localStorage.getItem(BACKUP_KEY);
      if (!raw) { backupReminder.className = 'backup-reminder warning'; backupReminderText.textContent = 'Backup: nunca exportado'; return; }
      const last = new Date(raw);
      if (isNaN(last.getTime())) { backupReminder.className = 'backup-reminder warning'; backupReminderText.textContent = 'Backup: nunca exportado'; return; }
      const diffDays = Math.floor((Date.now() - last.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays === 0) { backupReminder.className = 'backup-reminder ok'; backupReminderText.textContent = 'Último backup: hoje'; }
      else if (diffDays === 1) { backupReminder.className = 'backup-reminder ok'; backupReminderText.textContent = 'Último backup: há 1 dia'; }
      else if (diffDays < 7) { backupReminder.className = 'backup-reminder'; backupReminderText.textContent = `Último backup: há ${diffDays} dias`; }
      else { backupReminder.className = 'backup-reminder warning'; backupReminderText.textContent = `Último backup: há ${diffDays} dias`; }
    } catch (err) { backupReminder.className = 'backup-reminder'; backupReminderText.textContent = 'Backup indisponível'; }
  }
  function updateFilterCounts() {
    let andamento = 0, aprovados = 0, recusados = 0;
    for (const item of records) {
      if (item.stage !== 'final') andamento++;
      else if (item.finalStatus === 'aprovado') aprovados++;
      else if (item.finalStatus === 'recusado') recusados++;
    }
    countTodos.textContent = String(records.length);
    countAndamento.textContent = String(andamento);
    countAprovados.textContent = String(aprovados);
    countRecusados.textContent = String(recusados);
  }
  function showToast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2900);
  }
  function pulseCardToggle(cardId) {
    const cardEl = kanbanBoard.querySelector(`.crm-card[data-id="${CSS.escape(cardId)}"] .card-state-toggle`);
    if (cardEl) {
      cardEl.classList.remove('toggle-needs-attention');
      void cardEl.offsetWidth;
      cardEl.classList.add('toggle-needs-attention');
    }
  }

  /* =======================================================================
     PERSISTÊNCIA EM NUVEM (SUPABASE) + CACHE LOCAL
  ======================================================================= */
  async function loadClientsFromCloud() {
    if (!isCloudMode) return;
    try {
      const { data, error } = await supabase
        .from('clientes_b2b')
        .select('code, name')
        .order('name', { ascending: true });
      if (!error && Array.isArray(data) && data.length > 0) {
        CLIENTES_B2B.length = 0;
        data.forEach(c => CLIENTES_B2B.push({ code: c.code, name: c.name }));
      }
    } catch (err) {
      console.warn('Usando carteira B2B local (fallback):', err);
    }
  }

  async function loadData() {
    if (isCloudMode) {
      const { data, error } = await supabase
        .from('atendimentos')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        records = data.map(dbRowToRecord);
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(records)); } catch (_) {}
        return;
      }
      console.error('Erro ao carregar do Supabase:', error);
      showToast('Não foi possível sincronizar com a nuvem. Exibindo cache local.', 'error');
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          records = parsed.map(item => {
            const c = splitLegacyContact(item);
            const norm = normalizeRecordStage(item);
            return {
              ...item,
              ...norm,
              clientCode: item.clientCode ? String(item.clientCode) : '',
              contactName: c.contactName,
              phone: c.phone,
              contact: buildContactDisplay(c.contactName, c.phone),
              vendedor: item.vendedor ? String(item.vendedor) : '',
              quoteNumber: item.quoteNumber ? String(item.quoteNumber) : '',
              orderNumber: item.orderNumber ? String(item.orderNumber) : '',
              createdByLabel: item.createdByLabel || ''
            };
          });
          return;
        }
      }
    } catch (err) { console.error('Erro ao ler localStorage:', err); }
    records = JSON.parse(JSON.stringify(SEED_DATA));
  }

  function saveData(notify = false) {
    if (!canEdit()) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
      if (notify) showToast('Alterações salvas.', 'success');
    } catch (err) {
      console.error('Erro ao salvar no cache local:', err);
    }
  }

  async function upsertRecordCloud(item, isNew = false) {
    if (!isCloudMode || !canEdit()) return true;
    const row = recordToDbRow(item);
    let res;
    if (isNew) {
      res = await supabase.from('atendimentos').insert(row);
    } else {
      const { id, created_by, created_by_label, ...updates } = row;
      res = await supabase.from('atendimentos').update(updates).eq('id', id);
    }
    if (res.error) {
      console.error('Erro ao salvar no Supabase:', res.error);
      showToast('Erro ao salvar na nuvem: ' + res.error.message, 'error');
      return false;
    }
    return true;
  }

  async function deleteRecordCloud(id) {
    if (!isCloudMode || !isAdmin()) return true;
    const { error } = await supabase.from('atendimentos').delete().eq('id', id);
    if (error) {
      console.error('Erro ao excluir no Supabase:', error);
      showToast('Erro ao excluir na nuvem: ' + error.message, 'error');
      return false;
    }
    return true;
  }

  /* =======================================================================
     FILTRAGEM & GRÁFICOS
  ======================================================================= */
  function getFilteredRecords() {
    const q = searchQuery.trim().toLowerCase();
    return records.filter(item => {
      if (currentFilter === 'andamento' && item.stage === 'final') return false;
      if (currentFilter === 'aprovados' && !(item.stage === 'final' && item.finalStatus === 'aprovado')) return false;
      if (currentFilter === 'recusados' && !(item.stage === 'final' && item.finalStatus === 'recusado')) return false;
      if (q) {
        const haystack = [item.clientCode, item.client, item.city, item.contactName, item.phone, item.contact, item.product, item.vendedor, item.notes, item.quoteNumber, item.orderNumber]
          .filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }
  function renderDonut(svgEl, legendEl, tooltipEl, segments, valueFormatter) {
    const radius = 15.91549430918954;
    const total = segments.reduce((sum, s) => sum + (Number(s.value) || 0), 0);
    let svgContent = `<circle cx="21" cy="21" r="${radius}" fill="transparent" stroke="#E5E7EB" stroke-width="5"></circle>`;
    let offset = 0;
    if (total > 0) {
      segments.forEach((seg, idx) => {
        const val = Number(seg.value) || 0;
        if (val <= 0) return;
        const pct = (val / total) * 100;
        svgContent += `<circle class="donut-segment" data-seg-idx="${idx}" cx="21" cy="21" r="${radius}" fill="transparent" stroke="${seg.color}" stroke-width="5" stroke-dasharray="${pct.toFixed(2)} ${(100 - pct).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"></circle>`;
        offset += pct;
      });
    }
    svgEl.innerHTML = svgContent;
    legendEl.innerHTML = segments.map((seg, idx) => {
      const val = Number(seg.value) || 0;
      const pct = total > 0 ? Math.round((val / total) * 100) : 0;
      return `
        <div class="legend-item" data-seg-idx="${idx}">
          <div class="legend-label"><span class="legend-dot" style="background-color: ${seg.color};"></span><span>${escapeHtml(seg.label)}</span></div>
          <div class="legend-value-group"><span class="legend-value">${valueFormatter(val)}</span><span class="legend-pct">${pct}%</span></div>
        </div>
      `;
    }).join('');
    const setHighlight = (idx) => {
      const segEls = svgEl.querySelectorAll('.donut-segment');
      const legEls = legendEl.querySelectorAll('.legend-item');
      if (idx === null) {
        segEls.forEach(el => el.classList.remove('active', 'dimmed'));
        legEls.forEach(el => el.classList.remove('active'));
        if (tooltipEl) tooltipEl.classList.remove('visible');
        return;
      }
      segEls.forEach(el => {
        const isMatch = Number(el.dataset.segIdx) === idx;
        el.classList.toggle('active', isMatch);
        el.classList.toggle('dimmed', !isMatch);
      });
      legEls.forEach(el => el.classList.toggle('active', Number(el.dataset.segIdx) === idx));
      if (tooltipEl && segments[idx]) {
        const seg = segments[idx];
        const val = Number(seg.value) || 0;
        const pct = total > 0 ? Math.round((val / total) * 100) : 0;
        tooltipEl.textContent = `${seg.label}: ${valueFormatter(val)} (${pct}%)`;
        tooltipEl.classList.add('visible');
      }
    };
    svgEl.querySelectorAll('.donut-segment').forEach(el => {
      const idx = Number(el.dataset.segIdx);
      el.addEventListener('mouseenter', () => setHighlight(idx));
      el.addEventListener('mouseleave', () => setHighlight(null));
    });
    legendEl.querySelectorAll('.legend-item').forEach(el => {
      const idx = Number(el.dataset.segIdx);
      el.addEventListener('mouseenter', () => setHighlight(idx));
      el.addEventListener('mouseleave', () => setHighlight(null));
    });
  }
  function updateKPIs() {
    let openCount = 0, visitsCount = 0, pendingVal = 0, approvedVal = 0, rejectedVal = 0;
    for (const item of records) {
      const val = Number(item.value) || 0;
      if (item.stage !== 'final') openCount++;
      if (item.stage === 'visitas' && item.visitStatus === 'agendada') visitsCount++;
      if (item.stage === 'orcamento' && item.quoteStatus === 'analise') pendingVal += val;
      if (item.stage === 'final' && item.finalStatus === 'aprovado') approvedVal += val;
      if (item.stage === 'final' && item.finalStatus === 'recusado') rejectedVal += val;
    }
    chartVolumeCenter.textContent = String(openCount);
    renderDonut(chartVolumeSvg, chartVolumeLegend, chartVolumeTooltip, [
      { label: 'Visitas Agendadas', value: visitsCount, color: '#2563EB' },
      { label: 'Outros em Aberto', value: Math.max(0, openCount - visitsCount), color: '#212121' }
    ], v => `${v} atend.`);
    chartValuesCenter.textContent = formatCompactCurrency(pendingVal + approvedVal + rejectedVal);
    renderDonut(chartValuesSvg, chartValuesLegend, chartValuesTooltip, [
      { label: 'Em Análise', value: pendingVal, color: '#10B981' },
      { label: 'Aprovados', value: approvedVal, color: '#047857' },
      { label: 'Reprovados', value: rejectedVal, color: '#DC2626' }
    ], v => formatCurrency(v));
  }

  /* =======================================================================
     ALTERAÇÃO RÁPIDA DE TOGGLE NOS CARDS
  ======================================================================= */
  function setVisitSubStatus(id, nextStatus) {
    if (!canEdit()) return;
    const rec = records.find(r => r.id === id);
    if (!rec || rec.stage !== 'visitas') return;
    if (nextStatus === 'agendada' && !(rec.date || '').trim()) {
      showToast('Informe a data prevista para a visita agendada.', 'error');
      openEditModal(rec.id, {
        forceStage: 'visitas',
        forceVisitStatus: 'agendada',
        highlightField: 'date',
        alertMessage: 'É obrigatório informar a data prevista para marcar como Visita Agendada.'
      });
      return;
    }
    rec.visitStatus = nextStatus;
    saveData();
    upsertRecordCloud(rec, false);
    renderAll();
    showToast(nextStatus === 'concluida' ? 'Visita marcada como Concluída! Agora você pode mover para Orçamento.' : 'Status alterado para Visita Agendada.', 'info');
  }

  function setQuoteSubStatus(id, nextStatus) {
    if (!canEdit()) return;
    const rec = records.find(r => r.id === id);
    if (!rec || rec.stage !== 'orcamento') return;
    if (nextStatus === 'analise' && !(rec.quoteNumber || '').trim()) {
      showToast('Informe o N° do Orçamento para mudar para "Em Análise".', 'error');
      openEditModal(rec.id, {
        forceStage: 'orcamento',
        forceQuoteStatus: 'analise',
        highlightField: 'quoteNumber',
        alertMessage: 'É obrigatório informar o N° do Orçamento quando a proposta for enviada e estiver Em Análise.'
      });
      return;
    }
    rec.quoteStatus = nextStatus;
    saveData();
    upsertRecordCloud(rec, false);
    renderAll();
    showToast(nextStatus === 'analise' ? 'Orçamento marcado como Em Análise (enviado). Agora pode ir para Finalizado.' : 'Orçamento marcado como Em Elaboração.', 'info');
  }

  /* =======================================================================
     RENDERIZAÇÃO: KANBAN
  ======================================================================= */
  function renderKanban() {
    const filtered = getFilteredRecords();
    const adminMode = canEdit();
    kanbanBoard.innerHTML = '';

    STAGES.forEach((stage, stageIndex) => {
      const colItems = filtered.filter(r => r.stage === stage.id);
      const col = document.createElement('div');
      col.className = 'kanban-column';
      col.dataset.stage = stage.id;

      if (adminMode) {
        col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('drag-over'); });
        col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
        col.addEventListener('drop', e => {
          e.preventDefault();
          col.classList.remove('drag-over');
          if (draggedCardId) { moveCardToStage(draggedCardId, stage.id); draggedCardId = null; }
        });
      }

      const colTotalVal = colItems.reduce((sum, it) => sum + (Number(it.value) || 0), 0);
      let subFinancialHtml = '';
      if (stage.id === 'orcamento' && colTotalVal > 0) {
        const elabVal = colItems.filter(it => it.quoteStatus !== 'analise').reduce((s, it) => s + (Number(it.value) || 0), 0);
        const analiseVal = colItems.filter(it => it.quoteStatus === 'analise').reduce((s, it) => s + (Number(it.value) || 0), 0);
        subFinancialHtml = `
          <div class="column-subfinancial">
            <span class="sub-elab">Elab.: ${formatCompactCurrency(elabVal)}</span>
            <span>|</span>
            <span class="sub-analise">Análise: ${formatCompactCurrency(analiseVal)}</span>
          </div>
        `;
      }

      const header = document.createElement('div');
      header.className = 'column-header';
      header.innerHTML = `
        <div class="column-title-group">
          <div class="column-title">${stageIndex + 1}. ${escapeHtml(stage.title)}</div>
          <div class="column-subtitle">${escapeHtml(stage.subtitle)}</div>
          ${colTotalVal > 0 ? `<div class="column-financial">${formatCurrency(colTotalVal)}</div>` : ''}
          ${subFinancialHtml}
        </div>
        <span class="column-count">${colItems.length}</span>
      `;

      const body = document.createElement('div');
      body.className = 'column-body';
      if (colItems.length === 0) {
        body.innerHTML = `<div class="empty-column">${adminMode ? 'Arraste um card ou clique em + Novo Atendimento' : 'Nenhum atendimento nesta etapa'}</div>`;
      } else {
        colItems.forEach(item => body.appendChild(createCardElement(item, stageIndex)));
      }
      col.appendChild(header);
      col.appendChild(body);
      kanbanBoard.appendChild(col);
    });
  }

  function createCardElement(item, stageIndex) {
    const adminMode = canEdit();
    const card = document.createElement('article');
    card.className = 'crm-card';
    card.dataset.id = item.id;
    card.dataset.stage = item.stage;
    if (item.stage === 'visitas') card.dataset.substatus = item.visitStatus || 'agendada';
    if (item.stage === 'orcamento') card.dataset.substatus = item.quoteStatus || 'elaboracao';
    card.draggable = adminMode;

    if (item.stage === 'final') {
      if (item.finalStatus === 'aprovado') card.classList.add('status-aprovado');
      if (item.finalStatus === 'recusado') card.classList.add('status-recusado');
    }

    if (adminMode) {
      card.addEventListener('dragstart', e => {
        draggedCardId = item.id;
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', item.id);
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('dragging');
        document.querySelectorAll('.kanban-column.drag-over').forEach(c => c.classList.remove('drag-over'));
      });
    }

    const hasValue = Number(item.value) > 0;
    const isFinal = item.stage === 'final';
    const cInfo = splitLegacyContact(item);
    const contactDisplay = buildContactDisplay(cInfo.contactName, cInfo.phone);
    const prodList = String(item.product || '').split(',').map(s => s.trim()).filter(Boolean);

    let toggleHtml = '';
    if (item.stage === 'visitas') {
      const vs = item.visitStatus || 'agendada';
      toggleHtml = `
        <div class="card-state-toggle" role="group" aria-label="Estado da visita">
          <button type="button" data-action="visit-agendada" class="${vs === 'agendada' ? 'active st-agendada' : ''}" ${adminMode ? '' : 'disabled'} title="Visita Agendada (exige data prevista)">Agendada</button>
          <button type="button" data-action="visit-concluida" class="${vs === 'concluida' ? 'active st-concluida' : ''}" ${adminMode ? '' : 'disabled'} title="Visita Concluída (libera mover para Orçamento)">Concluída</button>
        </div>
      `;
    } else if (item.stage === 'orcamento') {
      const qs = item.quoteStatus || 'elaboracao';
      toggleHtml = `
        <div class="card-state-toggle" role="group" aria-label="Estado do orçamento">
          <button type="button" data-action="quote-elaboracao" class="${qs === 'elaboracao' ? 'active st-elaboracao' : ''}" ${adminMode ? '' : 'disabled'} title="Em Elaboração (bloqueia finalizar)">Em Elaboração</button>
          <button type="button" data-action="quote-analise" class="${qs === 'analise' ? 'active st-analise' : ''}" ${adminMode ? '' : 'disabled'} title="Em Análise / Enviado (libera finalizar)">Em Análise</button>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="card-top">
        <div class="card-client" title="${adminMode ? 'Clique para editar' : 'Clique para visualizar'}">${item.clientCode ? `<span class="card-client-code">${escapeHtml(item.clientCode)}</span>` : ''}${escapeHtml(item.client)}</div>
      </div>

      ${toggleHtml}

      <div class="card-meta">
        ${item.city ? `
          <div class="card-meta-row">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
            <span>${escapeHtml(item.city)}</span>
          </div>` : ''}
        ${contactDisplay ? `
          <div class="card-meta-row" style="justify-content: space-between; width: 100%;">
            <span style="display:inline-flex;align-items:center;gap:5px;min-width:0;overflow:hidden;text-overflow:ellipsis;">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(contactDisplay)}</span>
            </span>
            ${getContactQuickLinksHtml(cInfo.phone || contactDisplay)}
          </div>` : ''}
        ${item.date ? (() => {
          const urg = getDateUrgency(item);
          if (urg) {
            return `
              <div class="card-meta-row">
                <span class="date-badge ${urg.cls}" title="${urg.label}">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                  ${formatDateBR(item.date)} • ${urg.label}
                </span>
              </div>`;
          }
          return `
            <div class="card-meta-row">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              <span>${formatDateBR(item.date)}</span>
            </div>`;
        })() : ''}
      </div>

      ${prodList.length ? `<div class="card-products-list">${prodList.map(p => `<span class="card-product">${escapeHtml(p)}</span>`).join('')}</div>` : ''}
      ${(item.vendedor || item.quoteNumber || item.orderNumber || item.followUpDate || (item.stage === 'final' && item.finalStatus === 'recusado' && item.rejectionReason)) ? `
        <div class="card-badges">
          ${item.vendedor ? `<span class="badge-seller" title="Vendedor">👤 ${escapeHtml(item.vendedor)}</span>` : ''}
          ${item.quoteNumber ? `<span class="badge-doc" title="N° do Orçamento">Orç: #${escapeHtml(item.quoteNumber)}</span>` : ''}
          ${item.orderNumber ? `<span class="badge-order" title="N° do Pedido">Ped: #${escapeHtml(item.orderNumber)}</span>` : ''}
          ${item.followUpDate ? `<span class="badge-followup" title="Próximo Follow-up">Follow-up: ${formatDateBR(item.followUpDate)}</span>` : ''}
          ${(item.stage === 'final' && item.finalStatus === 'recusado' && item.rejectionReason) ? `<span class="badge-rejection" title="Motivo da Recusa">Motivo: ${escapeHtml(item.rejectionReason === 'Outro' && item.rejectionDetail ? item.rejectionDetail : item.rejectionReason)}</span>` : ''}
        </div>` : ''}
      ${hasValue ? `<div class="card-value">${formatCurrency(item.value)}</div>` : ''}
      ${item.createdByLabel ? `<div class="card-author-line" title="Criador/Digitador original">✍️ Gerado por ${escapeHtml(item.createdByLabel)}</div>` : ''}

      ${isFinal ? `
        <div class="final-decision-box">
          <button type="button" class="decision-btn btn-approve ${item.finalStatus === 'aprovado' ? 'selected' : ''}" data-action="approve" ${adminMode ? '' : 'disabled'}>✓ Aprovado</button>
          <button type="button" class="decision-btn btn-reject ${item.finalStatus === 'recusado' ? 'selected' : ''}" data-action="reject" ${adminMode ? '' : 'disabled'}>✕ Recusado</button>
        </div>` : ''}

      <div class="card-footer">
        <div class="card-move-btns">
          ${adminMode ? `
            <button type="button" class="move-btn" data-action="prev" title="Etapa anterior" ${stageIndex === 0 ? 'disabled' : ''}>←</button>
            <button type="button" class="move-btn" data-action="next" title="Próxima etapa" ${stageIndex === STAGES.length - 1 ? 'disabled' : ''}>→</button>
          ` : `<span style="font-size:0.72rem;color:var(--text-muted);font-weight:600;">Somente leitura</span>`}
        </div>
        <div class="card-action-btns">
          <button type="button" class="icon-action" data-action="print-card" title="Imprimir / Baixar PDF deste atendimento">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
          </button>
          <button type="button" class="icon-action" data-action="edit" title="${adminMode ? 'Editar atendimento' : 'Visualizar atendimento'}">
            ${adminMode
              ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>'
              : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'}
          </button>
          ${isAdmin() ? `
            <button type="button" class="icon-action delete" data-action="delete" title="Excluir atendimento">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
            </button>` : ''}
        </div>
      </div>
    `;

    card.querySelector('.card-client').addEventListener('click', () => openEditModal(item.id));
    card.querySelector('[data-action="print-card"]').addEventListener('click', e => { e.stopPropagation(); printSingleRecord(item); });
    card.querySelector('[data-action="edit"]').addEventListener('click', e => { e.stopPropagation(); openEditModal(item.id); });

    if (adminMode) {
      const btnVA = card.querySelector('[data-action="visit-agendada"]');
      const btnVC = card.querySelector('[data-action="visit-concluida"]');
      const btnQE = card.querySelector('[data-action="quote-elaboracao"]');
      const btnQA = card.querySelector('[data-action="quote-analise"]');
      if (btnVA) btnVA.addEventListener('click', e => { e.stopPropagation(); setVisitSubStatus(item.id, 'agendada'); });
      if (btnVC) btnVC.addEventListener('click', e => { e.stopPropagation(); setVisitSubStatus(item.id, 'concluida'); });
      if (btnQE) btnQE.addEventListener('click', e => { e.stopPropagation(); setQuoteSubStatus(item.id, 'elaboracao'); });
      if (btnQA) btnQA.addEventListener('click', e => { e.stopPropagation(); setQuoteSubStatus(item.id, 'analise'); });

      const btnDel = card.querySelector('[data-action="delete"]');
      if (btnDel) btnDel.addEventListener('click', e => { e.stopPropagation(); openConfirmDelete(item.id); });
      card.querySelector('[data-action="prev"]').addEventListener('click', e => { e.stopPropagation(); if (stageIndex > 0) moveCardToStage(item.id, STAGES[stageIndex - 1].id); });
      card.querySelector('[data-action="next"]').addEventListener('click', e => { e.stopPropagation(); if (stageIndex < STAGES.length - 1) moveCardToStage(item.id, STAGES[stageIndex + 1].id); });
      if (isFinal) {
        card.querySelector('[data-action="approve"]').addEventListener('click', e => { e.stopPropagation(); toggleFinalStatus(item.id, 'aprovado'); });
        card.querySelector('[data-action="reject"]').addEventListener('click', e => { e.stopPropagation(); toggleFinalStatus(item.id, 'recusado'); });
      }
    }
    return card;
  }

  /* =======================================================================
     RENDERIZAÇÃO: TABELA
  ======================================================================= */
  function renderTable() {
    const filtered = getFilteredRecords();
    const adminMode = canEdit();
    tableBody.innerHTML = '';

    if (filtered.length === 0) {
      tableBody.innerHTML = `<tr><td colspan="9" style="text-align: center; padding: 32px; color: var(--text-muted);">Nenhum atendimento encontrado com os filtros atuais.</td></tr>`;
      return;
    }

    filtered.forEach(item => {
      const stageInfo = getStageDisplayInfo(item);
      let statusBadge = `<span class="badge badge-pendente">Em andamento</span>`;
      if (item.stage === 'final') {
        if (item.finalStatus === 'aprovado') statusBadge = `<span class="badge badge-aprovado">✓ Aprovado</span>`;
        else if (item.finalStatus === 'recusado') statusBadge = `<span class="badge badge-recusado">✕ Recusado</span>`;
        else statusBadge = `<span class="badge badge-pendente">Pendente</span>`;
      }
      const cInfo = splitLegacyContact(item);
      const contactDisplay = buildContactDisplay(cInfo.contactName, cInfo.phone);
      const prodList = String(item.product || '').split(',').map(s => s.trim()).filter(Boolean);

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          <div style="font-weight: 700; color: var(--cinza-fundo); cursor: pointer;" class="tbl-edit">${item.clientCode ? `<span class="card-client-code">${escapeHtml(item.clientCode)}</span>` : ''}${escapeHtml(item.client)}</div>
          ${item.createdByLabel ? `<div class="card-author-line">✍️ Gerado por ${escapeHtml(item.createdByLabel)}</div>` : ''}
          ${contactDisplay ? `<div style="font-size: 0.76rem; color: var(--text-muted); display:flex; align-items:center; gap:4px;"><span>${escapeHtml(contactDisplay)}</span>${getContactQuickLinksHtml(cInfo.phone || contactDisplay)}</div>` : ''}
          ${(item.quoteNumber || item.orderNumber) ? `
            <div class="card-badges" style="margin-top: 4px;">
              ${item.quoteNumber ? `<span class="badge-doc">Orç: #${escapeHtml(item.quoteNumber)}</span>` : ''}
              ${item.orderNumber ? `<span class="badge-order">Ped: #${escapeHtml(item.orderNumber)}</span>` : ''}
            </div>` : ''}
        </td>
        <td>${escapeHtml(item.city || '—')}</td>
        <td>${item.vendedor ? `<span class="badge-seller">👤 ${escapeHtml(item.vendedor)}</span>` : '—'}</td>
        <td>${prodList.length ? `<div class="card-products-list">${prodList.map(p => `<span class="card-product">${escapeHtml(p)}</span>`).join('')}</div>` : '—'}</td>
        <td style="white-space: nowrap;">${(() => { const urg = getDateUrgency(item); return urg ? `<span class="date-badge ${urg.cls}">${formatDateBR(item.date)} • ${urg.label}</span>` : formatDateBR(item.date); })()}</td>
        <td style="font-weight: 700; color: var(--cinza-fundo); white-space: nowrap;">${Number(item.value) > 0 ? formatCurrency(item.value) : '—'}</td>
        <td><span class="badge ${stageInfo.badgeClass}">${escapeHtml(stageInfo.label)}</span></td>
        <td>${statusBadge}</td>
        <td style="text-align: right; white-space: nowrap;">
          <button type="button" class="icon-action tbl-print" title="Imprimir / Baixar PDF deste atendimento">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
          </button>
          <button type="button" class="icon-action tbl-edit" title="${adminMode ? 'Editar' : 'Visualizar'}">
            ${adminMode
              ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>'
              : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'}
          </button>
          ${isAdmin() ? `
            <button type="button" class="icon-action delete tbl-delete" title="Excluir">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
            </button>` : ''}
        </td>
      `;
      tr.querySelector('.tbl-print').addEventListener('click', () => printSingleRecord(item));
      tr.querySelectorAll('.tbl-edit').forEach(el => el.addEventListener('click', () => openEditModal(item.id)));
      const tblDel = tr.querySelector('.tbl-delete');
      if (tblDel) tblDel.addEventListener('click', () => openConfirmDelete(item.id));
      tableBody.appendChild(tr);
    });
  }

  function renderAll() {
    updateKPIs();
    updateFilterCounts();
    updateBackupReminder();
    if (currentView === 'kanban') {
      kanbanView.classList.remove('hidden');
      tableView.classList.add('hidden');
      renderKanban();
    } else {
      kanbanView.classList.add('hidden');
      tableView.classList.remove('hidden');
      renderTable();
    }
  }

  /* =======================================================================
     AÇÕES DE NEGÓCIO & TRAVAS DE TRANSIÇÃO
  ======================================================================= */
  function moveCardToStage(id, newStage) {
    if (!canEdit()) return;
    const rec = records.find(r => r.id === id);
    if (!rec || rec.stage === newStage) return;
    const currentIndex = STAGES.findIndex(s => s.id === rec.stage);
    const targetIndex = STAGES.findIndex(s => s.id === newStage);

    if (Math.abs(targetIndex - currentIndex) > 1) {
      showToast('Movimento bloqueado: o avanço ou recuo deve ser sequencial (uma etapa por vez).', 'error');
      return;
    }

    // Saindo de Visitas para Orçamento: exige "Visita Concluída"
    if (rec.stage === 'visitas' && newStage === 'orcamento' && rec.visitStatus !== 'concluida') {
      showToast('Marque a visita como "Concluída" no card antes de mover para Orçamento.', 'error');
      pulseCardToggle(rec.id);
      return;
    }

    // Entrando em Visitas (vindo de Contato): exige data prevista para Visita Agendada
    if (newStage === 'visitas' && !(rec.date || '').trim()) {
      showToast('Informe a data prevista da visita para mover para "Visitas".', 'error');
      openEditModal(rec.id, {
        forceStage: 'visitas',
        forceVisitStatus: 'agendada',
        highlightField: 'date',
        alertMessage: 'É obrigatório informar a data prevista para agendar a visita.'
      });
      return;
    }

    // Entrando em Orçamento (ou posterior): exige Vendedor
    if (targetIndex >= 2 && !(rec.vendedor || '').trim()) {
      showToast("Para avançar para 'Orçamento', informe o Vendedor (código e nome).", 'error');
      openEditModal(rec.id, {
        forceStage: newStage,
        highlightField: 'vendedor',
        alertMessage: "Para avançar para a etapa 'Orçamento' (ou posterior), informe o Vendedor (código e nome)."
      });
      return;
    }

    // Saindo de Orçamento para Finalizado: exige "Em Análise" + N° do Orçamento
    if (rec.stage === 'orcamento' && newStage === 'final') {
      if (rec.quoteStatus !== 'analise') {
        showToast('Mude o orçamento para "Em Análise" (enviado ao cliente) antes de mover para Finalizado.', 'error');
        pulseCardToggle(rec.id);
        return;
      }
      if (!(rec.quoteNumber || '').trim()) {
        showToast('Informe o N° do Orçamento antes de finalizar.', 'error');
        openEditModal(rec.id, {
          forceStage: 'orcamento',
          forceQuoteStatus: 'analise',
          highlightField: 'quoteNumber',
          alertMessage: 'É obrigatório informar o N° do Orçamento para enviar e finalizar.'
        });
        return;
      }
    }

    rec.stage = newStage;
    if (newStage === 'visitas' && !rec.visitStatus) rec.visitStatus = 'agendada';
    if (newStage === 'orcamento' && !rec.quoteStatus) rec.quoteStatus = 'elaboracao';
    if (newStage !== 'final') rec.finalStatus = 'pendente';

    saveData();
    upsertRecordCloud(rec, false);
    const stObj = STAGES.find(s => s.id === newStage);
    showToast(`Movido para "${stObj ? stObj.title : newStage}".`, 'info');
    renderAll();
  }

  function toggleFinalStatus(id, status) {
    if (!canEdit()) return;
    const rec = records.find(r => r.id === id);
    if (!rec) return;
    if (status === 'aprovado' && rec.finalStatus !== 'aprovado' && !(rec.orderNumber || '').trim()) {
      showToast('Informe o N° do Pedido para aprovar este orçamento.', 'error');
      openEditModal(rec.id, { forceStage: 'final', forceFinalStatus: 'aprovado', highlightField: 'orderNumber', alertMessage: 'É obrigatório inserir o N° do Pedido para marcar o orçamento como Aprovado.' });
      return;
    }
    if (status === 'recusado' && rec.finalStatus !== 'recusado' && !(rec.rejectionReason || '').trim()) {
      showToast('Informe o Motivo da Recusa para marcar este orçamento como Recusado.', 'error');
      openEditModal(rec.id, { forceStage: 'final', forceFinalStatus: 'recusado', highlightField: 'rejectionReason', alertMessage: 'É obrigatório informar o Motivo da Recusa para marcar o orçamento como Recusado.' });
      return;
    }
    rec.finalStatus = (rec.finalStatus === status) ? 'pendente' : status;
    saveData();
    upsertRecordCloud(rec, false);
    if (rec.finalStatus === 'aprovado') showToast('Orçamento marcado como Aprovado! ✓', 'success');
    else if (rec.finalStatus === 'recusado') showToast('Orçamento marcado como Recusado.', 'error');
    else showToast('Status final desmarcado (Pendente).', 'info');
    renderAll();
  }

  /* =======================================================================
     MODAIS
  ======================================================================= */
  function setFormReadOnly(readOnly) {
    cardForm.querySelectorAll('input, select, textarea').forEach(el => {
      if (el.type === 'hidden') return;
      el.disabled = readOnly;
    });
    readonlyNotice.classList.toggle('hidden', !readOnly);
    btnCancelModal.textContent = readOnly ? 'Fechar' : 'Cancelar';
    renderProductTags();
  }
  function clearModalAlerts() {
    modalRuleAlert.textContent = '';
    modalRuleAlert.classList.add('hidden');
    [fieldDate, fieldQuoteNumber, fieldOrderNumber, fieldRejectionReason, fieldRejectionDetail, fVendedor, fVendedorCodigo, fVendedorNome]
      .forEach(el => el.classList.remove('input-required-highlight'));
  }
  function toggleSellerManualInputs() { sellerManualRow.classList.toggle('hidden', fVendedor.value !== 'OUTRO'); }
  function setSellerFieldsFromValue(vendedorStr) {
    const val = (vendedorStr || '').trim();
    if (!val) { fVendedor.value = ''; fVendedorCodigo.value = ''; fVendedorNome.value = ''; }
    else if (FIXED_SELLERS.includes(val)) { fVendedor.value = val; fVendedorCodigo.value = ''; fVendedorNome.value = ''; }
    else {
      fVendedor.value = 'OUTRO';
      const parts = val.split(' - ');
      if (parts.length >= 2) { fVendedorCodigo.value = parts[0].trim(); fVendedorNome.value = parts.slice(1).join(' - ').trim(); }
      else { fVendedorCodigo.value = ''; fVendedorNome.value = val; }
    }
    toggleSellerManualInputs();
  }
  function getSellerValueFromFields() {
    if (fVendedor.value === 'OUTRO') {
      const cod = fVendedorCodigo.value.trim();
      const nome = fVendedorNome.value.trim();
      return (cod && nome) ? `${cod} - ${nome}` : '';
    }
    return fVendedor.value.trim();
  }
  function showModalAlert(message, targetInput) {
    clearModalAlerts();
    modalRuleAlert.textContent = '⚠ ' + message;
    modalRuleAlert.classList.remove('hidden');
    if (targetInput && canEdit()) { targetInput.classList.add('input-required-highlight'); setTimeout(() => targetInput.focus(), 60); }
  }
  function renderHistoryLog() {
    const readOnly = !canEdit();
    if (!currentHistoryLog.length) {
      historyLogList.innerHTML = `<div style="font-size:0.78rem;color:var(--text-muted);text-align:center;padding:8px;">Nenhuma interação registrada ainda.</div>`;
      return;
    }
    historyLogList.innerHTML = currentHistoryLog.map((entry, idx) => {
      const dt = new Date(entry.at);
      const dateLabel = isNaN(dt.getTime()) ? '' : dt.toLocaleString('pt-BR');
      return `
        <div class="history-log-item">
          <div class="history-log-item-head">
            <span>${escapeHtml(dateLabel)}</span>
            ${readOnly ? '' : `<button type="button" class="history-log-del" data-hist-del="${idx}" title="Remover registro">✕</button>`}
          </div>
          <div class="history-log-item-text">${escapeHtml(entry.text)}</div>
        </div>
      `;
    }).join('');
    if (!readOnly) {
      historyLogList.querySelectorAll('[data-hist-del]').forEach(btn => {
        btn.addEventListener('click', () => { currentHistoryLog.splice(Number(btn.dataset.histDel), 1); renderHistoryLog(); });
      });
    }
  }
  function addHistoryLogEntry(text) {
    if (!canEdit()) return;
    const clean = String(text || '').trim();
    if (!clean) return;
    currentHistoryLog.unshift({ at: new Date().toISOString(), text: clean });
    fieldHistoryInput.value = '';
    renderHistoryLog();
  }
  function updateRejectionReasonVisibility() {
    const show = (fieldStage.value === 'final' && fieldFinalStatus.value === 'recusado');
    rejectionReasonGroup.classList.toggle('hidden', !show);
    if (show) fieldRejectionDetail.classList.toggle('hidden', fieldRejectionReason.value !== 'Outro');
    else fieldRejectionDetail.classList.add('hidden');
  }
  function updateStageSubFieldsVisibility() {
    const st = fieldStage.value;
    visitStatusGroup.classList.toggle('hidden', st !== 'visitas');
    quoteStatusGroup.classList.toggle('hidden', st !== 'orcamento');
    finalStatusGroup.style.display = (st === 'final') ? 'flex' : 'none';
    labelDateRequired.style.display = (st === 'visitas' && fieldVisitStatus.value === 'agendada') ? 'inline' : 'none';
    labelQuoteRequired.style.display = (st === 'orcamento' && fieldQuoteStatus.value === 'analise') ? 'inline' : 'none';
    updateRejectionReasonVisibility();
  }
  function updateStageSelectConstraints(baseStageId) {
    const baseIndex = STAGES.findIndex(s => s.id === baseStageId);
    Array.from(fieldStage.options).forEach((opt, idx) => {
      opt.disabled = (baseIndex !== -1 && Math.abs(idx - baseIndex) > 1);
    });
  }

  function openNewModal() {
    if (!canEdit()) { showToast('Modo somente leitura: não é possível adicionar novos cards.', 'error'); return; }
    clearModalAlerts();
    setFormReadOnly(false);
    modalTitle.textContent = 'Novo Atendimento';
    fieldId.value = '';
    fieldClientCode.value = '';
    fieldClient.value = '';
    hideAllAutocomplete();
    fieldContactName.value = '';
    fieldPhone.value = '';
    fieldCity.value = '';
    setProductTagsFromString('');
    setSellerFieldsFromValue('');
    fieldDate.value = '';
    fieldFollowUpDate.value = '';
    fieldValue.value = 'R$ 0,00';
    fieldQuoteNumber.value = '';
    fieldOrderNumber.value = '';
    fieldStage.value = 'contato';
    fieldVisitStatus.value = 'agendada';
    fieldQuoteStatus.value = 'elaboracao';
    fieldFinalStatus.value = 'pendente';
    fieldRejectionReason.value = '';
    fieldRejectionDetail.value = '';
    fieldNotes.value = '';
    currentHistoryLog = [];
    fieldHistoryInput.value = '';
    renderHistoryLog();
    updateStageSelectConstraints('contato');
    updateStageSubFieldsVisibility();
    authorInfoBanner.classList.add('hidden');
    authorConfirmGroup.classList.remove('hidden');
    fieldAuthorPassword.value = '';
    fieldAuthorPassword.classList.remove('input-required-highlight');
    authorConfirmWho.textContent = getCurrentAuthorLabel() ? `(${getCurrentAuthorLabel()})` : '';
    initialFormSnapshot = getFormSnapshot();
    cardModalBackdrop.classList.add('open');
    setTimeout(() => fieldClientCode.focus(), 50);
  }

  function openEditModal(id, options = {}) {
    const rec = records.find(r => r.id === id);
    if (!rec) return;
    const readOnly = !canEdit();
    clearModalAlerts();
    modalTitle.textContent = readOnly ? 'Detalhes do Atendimento' : 'Editar Atendimento';
    fieldId.value = rec.id;
    fieldClientCode.value = rec.clientCode || '';
    fieldClient.value = rec.client || '';
    hideAllAutocomplete();
    const cInfo = splitLegacyContact(rec);
    fieldContactName.value = cInfo.contactName;
    fieldPhone.value = cInfo.phone;
    fieldCity.value = rec.city || '';
    setProductTagsFromString(rec.product || '');
    setSellerFieldsFromValue(rec.vendedor || '');
    fieldDate.value = rec.date || '';
    fieldFollowUpDate.value = rec.followUpDate || '';
    fieldValue.value = formatCurrency(rec.value || 0);
    fieldQuoteNumber.value = rec.quoteNumber || '';
    fieldOrderNumber.value = rec.orderNumber || '';
    const baseStage = rec.stage || 'contato';
    updateStageSelectConstraints(baseStage);
    fieldStage.value = options.forceStage || baseStage;
    fieldVisitStatus.value = options.forceVisitStatus || rec.visitStatus || 'agendada';
    fieldQuoteStatus.value = options.forceQuoteStatus || rec.quoteStatus || 'elaboracao';
    fieldFinalStatus.value = options.forceFinalStatus || rec.finalStatus || 'pendente';
    fieldRejectionReason.value = rec.rejectionReason || '';
    fieldRejectionDetail.value = rec.rejectionDetail || '';
    fieldNotes.value = rec.notes || '';
    currentHistoryLog = Array.isArray(rec.historyLog) ? JSON.parse(JSON.stringify(rec.historyLog)) : [];
    fieldHistoryInput.value = '';
    renderHistoryLog();
    updateStageSubFieldsVisibility();
    authorConfirmGroup.classList.add('hidden');
    fieldAuthorPassword.value = '';
    if (rec.createdByLabel) {
      const dtStr = rec.createdAt ? new Date(rec.createdAt).toLocaleString('pt-BR') : '';
      authorInfoText.textContent = dtStr
        ? `Atendimento gerado por ${rec.createdByLabel} em ${dtStr}`
        : `Atendimento gerado por ${rec.createdByLabel}`;
      authorInfoBanner.classList.remove('hidden');
    } else {
      authorInfoBanner.classList.add('hidden');
    }
    setFormReadOnly(readOnly);
    initialFormSnapshot = getFormSnapshot();
    cardModalBackdrop.classList.add('open');

    if (!readOnly && options.alertMessage) {
      const targetEl = options.highlightField === 'date' ? fieldDate
        : options.highlightField === 'quoteNumber' ? fieldQuoteNumber
        : options.highlightField === 'orderNumber' ? fieldOrderNumber
        : options.highlightField === 'rejectionReason' ? fieldRejectionReason
        : options.highlightField === 'vendedor'
          ? (fVendedor.value === 'OUTRO' ? (!fVendedorCodigo.value.trim() ? fVendedorCodigo : fVendedorNome) : fVendedor)
          : null;
      showModalAlert(options.alertMessage, targetEl);
    }
  }

  function openConfirmDelete(id) {
    if (!isAdmin()) return;
    const rec = records.find(r => r.id === id);
    if (!rec) return;
    pendingDeleteId = id;
    confirmMessage.textContent = `Tem certeza que deseja excluir "${rec.client}"? Essa ação não pode ser desfeita.`;
    confirmModalBackdrop.classList.add('open');
  }
  function closeConfirmModal() { pendingDeleteId = null; confirmModalBackdrop.classList.remove('open'); }

  /* =======================================================================
     BACKUP
  ======================================================================= */
  function getTodayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function isAutoBackupEnabled() {
    try { const v = localStorage.getItem(AUTO_BACKUP_ENABLED_KEY); return v === null ? true : v === 'true'; }
    catch (_) { return true; }
  }
  function setAutoBackupEnabled(enabled) {
    try { localStorage.setItem(AUTO_BACKUP_ENABLED_KEY, String(Boolean(enabled))); } catch (_) {}
    updateAutoBackupUI();
  }
  function updateAutoBackupUI() {
    const enabled = isAutoBackupEnabled();
    if (btnAutoBackupToggle) btnAutoBackupToggle.classList.toggle('active', enabled);
    if (autoBackupToggleText) autoBackupToggleText.textContent = enabled ? 'Auto Backup 17h45: ON' : 'Auto Backup 17h45: OFF';
  }
  function loadInternalSnapshots() {
    try { const raw = localStorage.getItem(AUTO_BACKUP_SNAPSHOTS_KEY); const parsed = raw ? JSON.parse(raw) : []; return Array.isArray(parsed) ? parsed : []; }
    catch (_) { return []; }
  }
  function saveInternalSnapshot(reason = 'auto') {
    if (!isAdmin()) return;
    const snapshots = loadInternalSnapshots();
    const now = new Date();
    const dateKey = getTodayKey();
    const entry = { id: 'snap-' + Date.now().toString(36), dateKey, createdAt: now.toISOString(), reason, count: records.length, data: JSON.parse(JSON.stringify(records)) };
    const filtered = (reason === 'auto' || reason === 'login' || reason === 'timer')
      ? snapshots.filter(s => !(s.dateKey === dateKey && (s.reason === 'auto' || s.reason === 'login' || s.reason === 'timer')))
      : snapshots;
    filtered.unshift(entry);
    try { localStorage.setItem(AUTO_BACKUP_SNAPSHOTS_KEY, JSON.stringify(filtered.slice(0, MAX_INTERNAL_SNAPSHOTS))); } catch (err) { console.error(err); }
  }
  function renderBackupHistoryModal() {
    const snapshots = loadInternalSnapshots();
    if (!snapshots.length) {
      snapshotList.innerHTML = `<div style="text-align:center;padding:18px;font-size:0.82rem;color:var(--text-muted);border:1px dashed var(--border-strong);border-radius:var(--radius-sm);">Nenhuma cópia interna salva ainda.</div>`;
      return;
    }
    snapshotList.innerHTML = snapshots.map(snap => {
      const dt = new Date(snap.createdAt);
      const dateStr = isNaN(dt.getTime()) ? snap.dateKey : dt.toLocaleString('pt-BR');
      const reasonLabel = snap.reason === 'manual' ? 'Manual' : (snap.reason === 'login' ? 'Auto (login)' : (snap.reason === 'timer' ? 'Auto (17h45)' : 'Auto'));
      return `
        <div class="snapshot-item">
          <div class="snapshot-meta"><strong>${escapeHtml(dateStr)}</strong><span>${snap.count} atendimento(s) • ${escapeHtml(reasonLabel)}</span></div>
          <div class="snapshot-actions">
            <button type="button" class="btn" data-snap-download="${escapeHtml(snap.id)}" style="padding:4px 8px;font-size:0.74rem;">JSON</button>
            <button type="button" class="btn btn-primary" data-snap-restore="${escapeHtml(snap.id)}" style="padding:4px 10px;font-size:0.74rem;">Restaurar</button>
          </div>
        </div>`;
    }).join('');
    snapshotList.querySelectorAll('[data-snap-download]').forEach(btn => {
      btn.addEventListener('click', () => {
        const snap = snapshots.find(s => s.id === btn.dataset.snapDownload);
        if (!snap) return;
        const blob = new Blob([JSON.stringify(snap.data, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = `crm_tecnico_snapshot_${snap.dateKey}.json`;
        document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
        showToast('Cópia interna baixada em JSON!', 'success');
      });
    });
    snapshotList.querySelectorAll('[data-snap-restore]').forEach(btn => {
      btn.addEventListener('click', () => {
        const snap = snapshots.find(s => s.id === btn.dataset.snapRestore);
        if (!snap || !Array.isArray(snap.data)) return;
        records = snap.data.map(item => ({ ...item, ...normalizeRecordStage(item) }));
        saveData(); renderAll(); backupHistoryModalBackdrop.classList.remove('open');
        showToast(`Cópia de ${snap.dateKey} restaurada (${records.length} registros).`, 'success');
      });
    });
  }
  function checkAndRunAutoBackup(trigger) {
    if (!isAdmin() || !isAutoBackupEnabled()) return;
    const today = getTodayKey();
    let lastAutoDate = '';
    try { lastAutoDate = localStorage.getItem(AUTO_BACKUP_LAST_DATE_KEY) || ''; } catch (_) {}
    if (trigger === 'login' && lastAutoDate !== today) {
      saveInternalSnapshot('login'); exportBackup(true);
      try { localStorage.setItem(AUTO_BACKUP_LAST_DATE_KEY, today); } catch (_) {}
      showToast('Backup diário automático realizado (login).', 'success');
      return;
    }
    if (trigger === 'timer') {
      const now = new Date();
      if (((now.getHours() > AUTO_BACKUP_HOUR) || (now.getHours() === AUTO_BACKUP_HOUR && now.getMinutes() >= AUTO_BACKUP_MINUTE)) && lastAutoDate !== today) {
        saveInternalSnapshot('timer'); exportBackup(true);
        try { localStorage.setItem(AUTO_BACKUP_LAST_DATE_KEY, today); } catch (_) {}
        showToast('Backup automático das 17h45 realizado!', 'success');
      }
    }
  }
  function startAutoBackupTimer() { stopAutoBackupTimer(); autoBackupTimerId = setInterval(() => checkAndRunAutoBackup('timer'), 60 * 1000); }
  function stopAutoBackupTimer() { if (autoBackupTimerId !== null) { clearInterval(autoBackupTimerId); autoBackupTimerId = null; } }
  function exportBackup(isAuto = false) {
    const blob = new Blob([JSON.stringify(records, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `crm_tecnico_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    try { localStorage.setItem(BACKUP_KEY, new Date().toISOString()); } catch (_) {}
    updateBackupReminder();
    if (!isAuto) showToast('Backup JSON exportado com sucesso!', 'success');
  }
  function importBackup(file) {
    if (!isAdmin() || !file) return;
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const parsed = JSON.parse(e.target.result);
        if (!Array.isArray(parsed)) throw new Error('Formato inválido');
        records = parsed.map(item => {
          const c = splitLegacyContact(item);
          const norm = normalizeRecordStage(item);
          return {
            id: item.id || generateId(),
            clientCode: String(item.clientCode || ''),
            client: String(item.client || 'Sem nome'),
            contactName: c.contactName,
            phone: c.phone,
            contact: buildContactDisplay(c.contactName, c.phone),
            city: String(item.city || ''),
            product: String(item.product || ''),
            vendedor: String(item.vendedor || ''),
            date: String(item.date || ''),
            followUpDate: String(item.followUpDate || ''),
            value: Number(item.value) || 0,
            quoteNumber: String(item.quoteNumber || ''),
            orderNumber: String(item.orderNumber || ''),
            ...norm,
            finalStatus: ['aprovado', 'recusado', 'pendente'].includes(item.finalStatus) ? item.finalStatus : 'pendente',
            rejectionReason: String(item.rejectionReason || ''),
            rejectionDetail: String(item.rejectionDetail || ''),
            notes: String(item.notes || ''),
            historyLog: Array.isArray(item.historyLog) ? item.historyLog : []
          };
        });
        saveData(); renderAll();
        showToast(`Backup restaurado e migrado (${records.length} registros).`, 'success');
      } catch (err) {
        console.error(err);
        showToast('Arquivo JSON inválido. Verifique o backup.', 'error');
      } finally { importFileInput.value = ''; }
    };
    reader.readAsText(file, 'utf-8');
  }

  /* =======================================================================
     LISTENERS
  ======================================================================= */
  btnToggleHeaderMenu.addEventListener('click', () => {
    const isOpen = headerCollapsibleMenu.classList.toggle('open');
    btnToggleHeaderMenu.classList.toggle('open', isOpen);
    btnToggleHeaderMenu.setAttribute('aria-expanded', String(isOpen));
    headerCollapsibleMenu.setAttribute('aria-hidden', String(!isOpen));
  });
  btnToggleCharts.addEventListener('click', () => {
    const isOpen = chartsPanel.classList.toggle('open');
    btnToggleCharts.setAttribute('aria-expanded', String(isOpen));
    chartsToggleLabel.textContent = isOpen ? 'Recolher gráficos' : 'Expandir gráficos';
  });

  btnNewCard.addEventListener('click', () => { closeHeaderMenu(); openNewModal(); });
  if (fabNewCard) fabNewCard.addEventListener('click', () => { closeHeaderMenu(); openNewModal(); });
  document.getElementById('btnCloseModal').addEventListener('click', requestCloseCardModal);
  btnCancelModal.addEventListener('click', requestCloseCardModal);
  cardModalBackdrop.addEventListener('click', e => { if (e.target === cardModalBackdrop) requestCloseCardModal(); });

  btnCloseUnsaved.addEventListener('click', () => unsavedModalBackdrop.classList.remove('open'));
  btnStayModal.addEventListener('click', () => unsavedModalBackdrop.classList.remove('open'));
  btnDiscardChanges.addEventListener('click', forceCloseCardModal);
  unsavedModalBackdrop.addEventListener('click', e => { if (e.target === unsavedModalBackdrop) unsavedModalBackdrop.classList.remove('open'); });

  btnPrintCardModal.addEventListener('click', () => {
    commitPendingProductInput();
    const contactName = fieldContactName.value.trim();
    const phone = formatPhoneMask(fieldPhone.value);
    printSingleRecord({
      id: fieldId.value || 'Novo',
      clientCode: fieldClientCode.value.trim(),
      client: fieldClient.value.trim(),
      contactName, phone, contact: buildContactDisplay(contactName, phone),
      city: fieldCity.value.trim(), product: fieldProduct.value.trim(),
      vendedor: getSellerValueFromFields(), date: fieldDate.value,
      value: parseCurrencyMask(fieldValue.value), quoteNumber: fieldQuoteNumber.value.trim(),
      orderNumber: fieldOrderNumber.value.trim(), stage: fieldStage.value,
      visitStatus: fieldVisitStatus.value, quoteStatus: fieldQuoteStatus.value,
      finalStatus: fieldStage.value === 'final' ? fieldFinalStatus.value : 'pendente',
      notes: fieldNotes.value.trim()
    });
  });

  fieldPhone.addEventListener('input', () => { fieldPhone.value = formatPhoneMask(fieldPhone.value); });
  productTagsWrapper.addEventListener('click', () => { if (canEdit()) fieldProductInput.focus(); });
  fieldProductInput.addEventListener('keydown', e => {
    if (!canEdit()) return;
    if (e.key === ',' || e.key === 'Enter') { e.preventDefault(); commitPendingProductInput(); }
    else if (e.key === 'Backspace' && !fieldProductInput.value && productTags.length > 0) { productTags.pop(); syncProductHiddenInput(); renderProductTags(); }
  });
  fieldProductInput.addEventListener('input', () => { if (canEdit() && fieldProductInput.value.includes(',')) commitPendingProductInput(); });
  fieldProductInput.addEventListener('blur', () => { if (canEdit()) commitPendingProductInput(); });

  fieldStage.addEventListener('change', updateStageSubFieldsVisibility);
  fieldVisitStatus.addEventListener('change', updateStageSubFieldsVisibility);
  fieldQuoteStatus.addEventListener('change', updateStageSubFieldsVisibility);
  fieldFinalStatus.addEventListener('change', updateRejectionReasonVisibility);
  fieldRejectionReason.addEventListener('change', () => {
    fieldRejectionReason.classList.remove('input-required-highlight');
    fieldRejectionDetail.classList.toggle('hidden', fieldRejectionReason.value !== 'Outro');
    if (fieldRejectionReason.value === 'Outro') setTimeout(() => fieldRejectionDetail.focus(), 40);
  });
  fieldRejectionDetail.addEventListener('input', () => { if (fieldRejectionDetail.value.trim()) fieldRejectionDetail.classList.remove('input-required-highlight'); });
  btnAddHistoryLog.addEventListener('click', () => addHistoryLogEntry(fieldHistoryInput.value));
  fieldHistoryInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addHistoryLogEntry(fieldHistoryInput.value); } });
  fVendedor.addEventListener('change', () => { toggleSellerManualInputs(); fVendedor.classList.remove('input-required-highlight'); if (fVendedor.value === 'OUTRO') setTimeout(() => fVendedorCodigo.focus(), 40); });
  fVendedorCodigo.addEventListener('input', () => { if (fVendedorCodigo.value.trim()) fVendedorCodigo.classList.remove('input-required-highlight'); });
  fVendedorNome.addEventListener('input', () => { if (fVendedorNome.value.trim()) fVendedorNome.classList.remove('input-required-highlight'); });
  fieldDate.addEventListener('input', () => { if (fieldDate.value) fieldDate.classList.remove('input-required-highlight'); });
  fieldQuoteNumber.addEventListener('input', () => { if (fieldQuoteNumber.value.trim()) fieldQuoteNumber.classList.remove('input-required-highlight'); });
  fieldOrderNumber.addEventListener('input', () => { if (fieldOrderNumber.value.trim()) fieldOrderNumber.classList.remove('input-required-highlight'); });
  fieldValue.addEventListener('input', () => { fieldValue.value = formatCurrencyMask(fieldValue.value); });
  fieldValue.addEventListener('focus', () => { if (!fieldValue.value.trim()) fieldValue.value = 'R$ 0,00'; });

  cardForm.addEventListener('submit', async e => {
    e.preventDefault();
    if (!canEdit()) { showToast('Ação bloqueada no modo somente leitura.', 'error'); return; }
    commitPendingProductInput();
    const clientName = fieldClient.value.trim();
    if (!clientName) return;

    const id = fieldId.value;
    const stage = fieldStage.value;
    const visitStatus = fieldVisitStatus.value;
    const quoteStatus = fieldQuoteStatus.value;
    const finalStatus = stage === 'final' ? fieldFinalStatus.value : 'pendente';
    const date = fieldDate.value;
    const quoteNumber = fieldQuoteNumber.value.trim();
    const orderNumber = fieldOrderNumber.value.trim();
    const vendedor = getSellerValueFromFields();
    const contactName = fieldContactName.value.trim();
    const phone = formatPhoneMask(fieldPhone.value);

    const existingRec = id ? records.find(r => r.id === id) : null;
    const currentStage = existingRec ? existingRec.stage : 'contato';
    const currentIdx = STAGES.findIndex(s => s.id === currentStage);
    const targetIdx = STAGES.findIndex(s => s.id === stage);

    if (Math.abs(targetIdx - currentIdx) > 1) {
      showModalAlert('Não é permitido pular etapas. Avance ou recue apenas uma etapa por vez.', fieldStage);
      showToast('Movimento bloqueado: o fluxo deve ser sequencial.', 'error');
      return;
    }
    if (stage === 'visitas' && visitStatus === 'agendada' && !date) {
      showModalAlert('É obrigatório informar a data prevista para Visita Agendada.', fieldDate);
      showToast('Informe a data prevista da visita.', 'error');
      return;
    }
    if (existingRec && existingRec.stage === 'visitas' && stage === 'orcamento' && existingRec.visitStatus !== 'concluida') {
      showModalAlert('A visita precisa estar marcada como "Visita Concluída" antes de avançar para Orçamento.', fieldStage);
      return;
    }
    if (targetIdx >= 2 && !vendedor) {
      const msg = "Para avançar para a etapa 'Orçamento' (ou posterior), informe o Vendedor (código e nome).";
      if (fVendedor.value === 'OUTRO') {
        const targetInput = !fVendedorCodigo.value.trim() ? fVendedorCodigo : fVendedorNome;
        showModalAlert(msg, targetInput);
        if (!fVendedorCodigo.value.trim()) fVendedorCodigo.classList.add('input-required-highlight');
        if (!fVendedorNome.value.trim()) fVendedorNome.classList.add('input-required-highlight');
      } else showModalAlert(msg, fVendedor);
      showToast(msg, 'error');
      return;
    }
    if (stage === 'orcamento' && quoteStatus === 'analise' && !quoteNumber) {
      showModalAlert('É obrigatório informar o N° do Orçamento para marcar como "Em Análise".', fieldQuoteNumber);
      showToast('Informe o N° do Orçamento para continuar.', 'error');
      return;
    }
    if (existingRec && existingRec.stage === 'orcamento' && stage === 'final' && existingRec.quoteStatus !== 'analise') {
      showModalAlert('O orçamento precisa estar marcado como "Em Análise" antes de ir para Finalizado.', fieldStage);
      return;
    }
    if (stage === 'final' && finalStatus === 'aprovado' && !orderNumber) {
      showModalAlert('É obrigatório informar o N° do Pedido para salvar o orçamento como Aprovado.', fieldOrderNumber);
      showToast('Informe o N° do Pedido para aprovar o orçamento.', 'error');
      return;
    }
    const rejectionReason = (stage === 'final' && finalStatus === 'recusado') ? fieldRejectionReason.value.trim() : '';
    const rejectionDetail = (stage === 'final' && finalStatus === 'recusado' && rejectionReason === 'Outro') ? fieldRejectionDetail.value.trim() : '';
    if (stage === 'final' && finalStatus === 'recusado' && !rejectionReason) {
      showModalAlert('É obrigatório selecionar o Motivo da Recusa para salvar como Recusado.', fieldRejectionReason);
      return;
    }
    if (stage === 'final' && finalStatus === 'recusado' && rejectionReason === 'Outro' && !rejectionDetail) {
      showModalAlert('Descreva brevemente o motivo da recusa no campo abaixo.', fieldRejectionDetail);
      return;
    }
    if (fieldHistoryInput.value.trim()) addHistoryLogEntry(fieldHistoryInput.value);

    let createdBy = existingRec ? (existingRec.createdBy || null) : (currentUser ? currentUser.id : null);
    let createdByLabel = existingRec ? (existingRec.createdByLabel || '') : getCurrentAuthorLabel();
    let createdAt = existingRec ? (existingRec.createdAt || '') : new Date().toISOString();

    // Para NOVO atendimento: exige confirmação com a senha do digitador logado
    if (!id) {
      const authorPwd = fieldAuthorPassword.value;
      if (!authorPwd) {
        showModalAlert('Digite sua senha pessoal para confirmar a autoria deste novo atendimento.', fieldAuthorPassword);
        showToast('Confirme sua senha para salvar o novo atendimento.', 'error');
        return;
      }
      if (isCloudMode && currentUser && currentUser.email) {
        const { error: verifyErr } = await supabase.auth.signInWithPassword({
          email: currentUser.email,
          password: authorPwd
        });
        if (verifyErr) {
          showModalAlert('Senha incorreta! O atendimento só pode ser criado após confirmar a senha do digitador logado.', fieldAuthorPassword);
          showToast('Senha de confirmação incorreta.', 'error');
          fieldAuthorPassword.select();
          return;
        }
      }
    }

    const dataObj = {
      id: id || generateId(),
      clientCode: fieldClientCode.value.trim(),
      client: clientName, contactName, phone, contact: buildContactDisplay(contactName, phone),
      city: fieldCity.value.trim(), product: fieldProduct.value.trim(), vendedor,
      date, followUpDate: fieldFollowUpDate.value, value: parseCurrencyMask(fieldValue.value),
      quoteNumber, orderNumber, stage, visitStatus, quoteStatus, finalStatus,
      rejectionReason, rejectionDetail, notes: fieldNotes.value.trim(), historyLog: currentHistoryLog,
      createdBy, createdByLabel, createdAt
    };

    const ok = await upsertRecordCloud(dataObj, !id);
    if (!ok) return;

    if (id) {
      const idx = records.findIndex(r => r.id === id);
      if (idx !== -1) records[idx] = dataObj;
      showToast('Atendimento atualizado!', 'success');
    } else {
      records.unshift(dataObj);
      showToast(`Novo atendimento adicionado por ${createdByLabel || 'você'}!`, 'success');
    }
    saveData(); forceCloseCardModal(); renderAll();
  });

  document.getElementById('btnCloseConfirm').addEventListener('click', closeConfirmModal);
  document.getElementById('btnCancelConfirm').addEventListener('click', closeConfirmModal);
  confirmModalBackdrop.addEventListener('click', e => { if (e.target === confirmModalBackdrop) closeConfirmModal(); });
  document.getElementById('btnDoDelete').addEventListener('click', async () => {
    if (!isAdmin()) return;
    if (pendingDeleteId) {
      const ok = await deleteRecordCloud(pendingDeleteId);
      if (!ok) return;
      records = records.filter(r => r.id !== pendingDeleteId);
      saveData(); renderAll();
      showToast('Atendimento excluído.', 'info');
    }
    closeConfirmModal();
  });

  btnViewKanban.addEventListener('click', () => { closeHeaderMenu(); currentView = 'kanban'; btnViewKanban.classList.add('active'); btnViewTable.classList.remove('active'); renderAll(); });
  btnViewTable.addEventListener('click', () => { closeHeaderMenu(); currentView = 'table'; btnViewTable.classList.add('active'); btnViewKanban.classList.remove('active'); renderAll(); });
  searchInput.addEventListener('input', e => { searchQuery = e.target.value; renderAll(); });
  filterPills.forEach(pill => {
    pill.addEventListener('click', () => { filterPills.forEach(p => p.classList.remove('active')); pill.classList.add('active'); currentFilter = pill.dataset.filter; renderAll(); });
  });

  btnAutoBackupToggle.addEventListener('click', () => {
    if (!isAdmin()) return;
    const next = !isAutoBackupEnabled();
    setAutoBackupEnabled(next);
    showToast(next ? 'Backup automático (login + 17h45) ativado.' : 'Backup automático desativado.', next ? 'success' : 'info');
  });
  btnBackupHistory.addEventListener('click', () => { closeHeaderMenu(); renderBackupHistoryModal(); backupHistoryModalBackdrop.classList.add('open'); });
  btnCloseBackupHistory.addEventListener('click', () => backupHistoryModalBackdrop.classList.remove('open'));
  btnDoneBackupHistory.addEventListener('click', () => backupHistoryModalBackdrop.classList.remove('open'));
  backupHistoryModalBackdrop.addEventListener('click', e => { if (e.target === backupHistoryModalBackdrop) backupHistoryModalBackdrop.classList.remove('open'); });
  btnSaveSnapshotNow.addEventListener('click', () => { saveInternalSnapshot('manual'); renderBackupHistoryModal(); showToast('Cópia interna criada com sucesso!', 'success'); });
  btnExport.addEventListener('click', () => { closeHeaderMenu(); exportBackup(false); });
  btnImportTrigger.addEventListener('click', () => { closeHeaderMenu(); if (isAdmin()) importFileInput.click(); });
  importFileInput.addEventListener('change', e => importBackup(e.target.files[0]));
  btnPrint.addEventListener('click', () => { closeHeaderMenu(); printAllRecordsList(); });
  btnPrintCharts.addEventListener('click', e => { e.stopPropagation(); printChartsOnly(); });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (isAutocompleteOpen()) { hideAllAutocomplete(); return; }
      if (backupHistoryModalBackdrop.classList.contains('open')) backupHistoryModalBackdrop.classList.remove('open');
      else if (unsavedModalBackdrop.classList.contains('open')) unsavedModalBackdrop.classList.remove('open');
      else if (confirmModalBackdrop.classList.contains('open')) closeConfirmModal();
      else if (cardModalBackdrop.classList.contains('open')) requestCloseCardModal();
    }
  });

  /* =======================================================================
     AUTOCOMPLETE DE CLIENTES (CARTEIRA B2B)
  ======================================================================= */
  const CLIENTES_B2B = Array.isArray(window.CARTEIRA_B2B_CLIENTES) ? window.CARTEIRA_B2B_CLIENTES : [];
  let activeAutocompleteList = null;
  let activeAutocompleteIndex = -1;
  let activeAutocompleteItems = [];

  function normalizeSearchText(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function isAutocompleteOpen() {
    return (clientCodeSuggestions && !clientCodeSuggestions.classList.contains('hidden'))
      || (clientNameSuggestions && !clientNameSuggestions.classList.contains('hidden'));
  }

  function hideAllAutocomplete() {
    if (clientCodeSuggestions) {
      clientCodeSuggestions.classList.add('hidden');
      clientCodeSuggestions.innerHTML = '';
    }
    if (clientNameSuggestions) {
      clientNameSuggestions.classList.add('hidden');
      clientNameSuggestions.innerHTML = '';
    }
    activeAutocompleteList = null;
    activeAutocompleteIndex = -1;
    activeAutocompleteItems = [];
  }

  function selectAutocompleteClient(client) {
    if (!client) return;
    fieldClientCode.value = client.code;
    fieldClient.value = client.name;
    hideAllAutocomplete();
  }

  function getClientMatches(rawQuery, mode) {
    const q = normalizeSearchText(rawQuery);
    if (q.length < 2) return [];
    const prefixMatches = [];
    const containsMatches = [];

    for (const c of CLIENTES_B2B) {
      const codeNorm = normalizeSearchText(c.code);
      const nameNorm = normalizeSearchText(c.name);
      if (mode === 'code') {
        if (codeNorm.startsWith(q)) prefixMatches.push(c);
        else if (codeNorm.includes(q) || nameNorm.includes(q)) containsMatches.push(c);
      } else {
        if (nameNorm.startsWith(q) || codeNorm.startsWith(q)) prefixMatches.push(c);
        else if (nameNorm.includes(q) || codeNorm.includes(q)) containsMatches.push(c);
      }
    }
    return prefixMatches.concat(containsMatches).slice(0, 12);
  }

  function updateAutocompleteHighlight(dropdownEl) {
    if (!dropdownEl) return;
    const items = dropdownEl.querySelectorAll('.autocomplete-item');
    items.forEach((el, idx) => {
      const isActive = idx === activeAutocompleteIndex;
      el.classList.toggle('active', isActive);
      if (isActive) el.scrollIntoView({ block: 'nearest' });
    });
  }

  function renderAutocomplete(inputEl, dropdownEl, mode) {
    if (!canEdit()) { hideAllAutocomplete(); return; }
    const matches = getClientMatches(inputEl.value, mode);
    if (!matches.length) {
      hideAllAutocomplete();
      return;
    }

    if (dropdownEl === clientCodeSuggestions && clientNameSuggestions) {
      clientNameSuggestions.classList.add('hidden');
      clientNameSuggestions.innerHTML = '';
    } else if (clientCodeSuggestions) {
      clientCodeSuggestions.classList.add('hidden');
      clientCodeSuggestions.innerHTML = '';
    }

    dropdownEl.classList.toggle('dropdown-wide', mode === 'code');
    dropdownEl.innerHTML = matches.map((c, idx) => `
      <div class="autocomplete-item" role="option" data-ac-idx="${idx}">
        <span class="autocomplete-code">${escapeHtml(c.code)}</span>
        <span class="autocomplete-name" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</span>
      </div>
    `).join('');

    dropdownEl.querySelectorAll('.autocomplete-item').forEach(itemEl => {
      itemEl.addEventListener('mousedown', e => {
        e.preventDefault();
        const idx = Number(itemEl.dataset.acIdx);
        selectAutocompleteClient(matches[idx]);
      });
    });

    dropdownEl.classList.remove('hidden');
    activeAutocompleteList = dropdownEl;
    activeAutocompleteItems = matches;
    activeAutocompleteIndex = -1;
  }

  function bindAutocompleteEvents(inputEl, dropdownEl, mode) {
    if (!inputEl || !dropdownEl) return;
    inputEl.addEventListener('input', () => renderAutocomplete(inputEl, dropdownEl, mode));
    inputEl.addEventListener('focus', () => {
      if (normalizeSearchText(inputEl.value).length >= 2) {
        renderAutocomplete(inputEl, dropdownEl, mode);
      }
    });
    inputEl.addEventListener('blur', () => {
      setTimeout(() => hideAllAutocomplete(), 150);
    });
    inputEl.addEventListener('keydown', e => {
      if (dropdownEl.classList.contains('hidden') || activeAutocompleteList !== dropdownEl) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeAutocompleteIndex = (activeAutocompleteIndex + 1) % activeAutocompleteItems.length;
        updateAutocompleteHighlight(dropdownEl);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeAutocompleteIndex = activeAutocompleteIndex <= 0 ? activeAutocompleteItems.length - 1 : activeAutocompleteIndex - 1;
        updateAutocompleteHighlight(dropdownEl);
      } else if (e.key === 'Enter' && activeAutocompleteIndex >= 0) {
        e.preventDefault();
        selectAutocompleteClient(activeAutocompleteItems[activeAutocompleteIndex]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        hideAllAutocomplete();
      }
    });
  }

  bindAutocompleteEvents(fieldClientCode, clientCodeSuggestions, 'code');
  bindAutocompleteEvents(fieldClient, clientNameSuggestions, 'name');
})();