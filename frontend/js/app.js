/**
 * ============================================================================
 * E-KAS KELAS — KONTROLER UTAMA (LOGIN-ONLY • JENJANG SMA/SMK)
 * ============================================================================
 * Fitur Lengkap:
 * - Gerbang Masuk Privat (Split-Screen PIN Bendahara / Wali Kelas)
 * - Dashboard Bento Grid Asimetris (+ tombol cepat "+1 Minggu Aktif")
 * - Iuran & Siswa (mingguMulai pindahan masuk, Slide-Over Drawer + pratinjau
 *   alokasi, WhatsApp generator SMA/SMK, CRUD soft delete, impor Excel/CSV)
 * - Buku Kas & Nota (kompresi gambar otomatis, status terkunci saat Disetujui,
 *   catatan penolakan tampil langsung + ajukan ulang saat Ditolak)
 * - Panel Audit Wali Kelas (Setujui/Tolak + Buka Kembali transaksi terkunci)
 * - Laporan Cash Opname, Export Excel (.xlsx), & Cetak LPJ 1 Halaman A4
 * - Pengaturan Terpisah (Bendahara: identitas/tarif/PIN Bendahara;
 *   Wali Kelas: ubah PIN Wali Kelas & reset PIN Bendahara)
 * ============================================================================
 */

import {
  DEFAULT_CONFIG_FALLBACK,
  KAS_CATEGORIES,
  QUICK_AMOUNTS,
  SCHOOL_OPTIONS,
  SEMESTER_OPTIONS,
  STATUS_META,
  STORAGE_KEYS,
  YEAR_OPTIONS,
  clearApiUrl,
  getApiUrl,
  isDemoMode,
  readLoginPrefs,
  setApiUrl,
  writeLoginPrefs
} from './config.js';
import {
  buildStudentWeekGrid,
  buildWhatsAppReceiptUrl,
  buildWhatsAppReminderUrl,
  calculateCashOpname,
  computeCheckNominal,
  escapeHtml,
  formatCompactRupiah,
  formatRupiah,
  formatTanggalIndo,
  formatTimestampIndo,
  getDrivePreviewUrl,
  getMonthLabelIndo,
  previewIuranAllocation,
  todayIsoDate
} from './calculator.js';
import { api, compressReceiptFile, setSessionToken } from './api.js';
import { createExtraTabs } from './extra-tabs.js';

const state = {
  view: 'login', // 'login' | 'admin'
  selectedLoginRole: 'Bendahara', // 'Bendahara' | 'Bendahara 2' | 'Wali Kelas'
  loginSekolah: SCHOOL_OPTIONS[0],
  loginSemester: 'Ganjil',
  loginTahunAjaran: YEAR_OPTIONS[2],
  periodWarning: '',
  selectedArchiveIdx: 0,
  adminTab: 'dashboard',
  centang: { selection: {}, metode: 'Tunai', tanggal: todayIsoDate(), search: '' },
  patunganProgramId: '',
  lastReceipt: null,
  lpjMonth: 'ALL',
  opnameNote: '',
  adminData: null,
  iuranSearch: '',
  iuranFilter: 'ALL',
  kasFilterJenis: 'ALL',
  kasFilterAudit: 'ALL',
  kasSearch: '',
  auditSubTab: 'pending',
  physicalCashInput: '',
  drawerStudentId: null,
  drawerNominalInput: '',
  drawerMetode: 'Tunai',
  drawerTanggal: todayIsoDate(),
  drawerKeterangan: '',
  auth: {
    pin: '',
    role: '',
    actorLabel: ''
  },
  adminChart: null
};

const $ = (id) => document.getElementById(id);

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons({ attrs: { 'stroke-width': 1.75 } });
  }
}

function showToast(message, type = 'info') {
  const container = $('toast-container');
  if (!container) return;

  const palette = {
    success: 'bg-white border-emerald-200 text-slate-900',
    error: 'bg-white border-red-200 text-red-800',
    info: 'bg-white border-slate-200 text-slate-900'
  };
  const iconMap = {
    success: 'check-circle-2',
    error: 'alert-circle',
    info: 'info'
  };
  const iconColor = {
    success: 'text-[#0D6E5C]',
    error: 'text-red-600',
    info: 'text-slate-600'
  };

  const el = document.createElement('div');
  el.className = `pointer-events-auto flex items-start gap-2.5 p-3.5 rounded-xl border shadow-md text-xs font-medium transition-all ${palette[type] || palette.info}`;
  el.innerHTML = `
    <i data-lucide="${iconMap[type] || 'info'}" class="w-4 h-4 shrink-0 mt-0.5 ${iconColor[type] || iconColor.info}"></i>
    <span class="flex-1 leading-relaxed">${escapeHtml(message)}</span>
  `;
  container.appendChild(el);
  refreshIcons();

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(4px)';
    setTimeout(() => el.remove(), 180);
  }, 3800);
}

function sanitizeSafeUrl(url) {
  const s = String(url || '').trim();
  if (/^https?:\/\//i.test(s) || /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(s)) {
    return s;
  }
  return '';
}

function getStatusPillHtml(statusKey) {
  const meta = STATUS_META[statusKey] || {
    label: statusKey || '-',
    badgeClass: 'badge-netral'
  };
  return `<span class="status-pill ${meta.badgeClass}">${escapeHtml(meta.label)}</span>`;
}

function getMethodPillHtml(metode) {
  const cls = metode === 'Tunai' ? 'badge-tunai' : 'badge-nontunai';
  return `<span class="status-pill ${cls}">${escapeHtml(metode || '-')}</span>`;
}

function formatBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

/* ============================================================================
 * CACHE SESI & KONEKSI
 * ============================================================================ */

function getCacheScope() {
  return getApiUrl() || 'demo';
}

function readAdminCache() {
  try {
    const raw = sessionStorage.getItem('ekaskelas_admin_cache_v2');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.scope === getCacheScope() && parsed.data) {
      return parsed.data;
    }
  } catch (err) {
    // Abaikan error storage
  }
  return null;
}

function writeAdminCache(data) {
  if (!data) return;
  try {
    sessionStorage.setItem(
      'ekaskelas_admin_cache_v2',
      JSON.stringify({ scope: getCacheScope(), savedAt: Date.now(), data })
    );
  } catch (err) {
    // Abaikan jika storage penuh
  }
}

function getInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '--';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function updateOfflineBadge() {
  const btn = $('btn-offline-queue');
  if (!btn) return;
  const size = api.getOfflineQueueSize();
  btn.classList.toggle('hidden', size === 0 || state.view !== 'admin');
  const count = $('offline-queue-count');
  if (count) count.textContent = String(size);
}

async function syncOfflineQueue(silentIfEmpty = true) {
  if (!state.auth.pin || isDemoMode()) {
    updateOfflineBadge();
    return;
  }
  const size = api.getOfflineQueueSize();
  if (size === 0) {
    if (!silentIfEmpty) showToast('Tidak ada transaksi offline yang menunggu.', 'info');
    updateOfflineBadge();
    return;
  }
  try {
    const result = await api.flushOfflineQueue(state.auth.pin);
    if (result.synced > 0) {
      state.adminData = await api.getAdminData(state.auth.pin);
      writeAdminCache(state.adminData);
      renderAdminWorkspace();
      showToast(`${result.synced} transaksi offline berhasil dikirim ke Google Sheets.`, 'success');
    }
    if (result.failed && result.failed.length > 0) {
      showToast(`${result.failed.length} transaksi offline ditolak server: ${result.failed[0].error}`, 'error');
    }
    if (result.remaining > 0 && result.synced === 0) {
      showToast('Koneksi belum tersedia. Transaksi tetap tersimpan di perangkat.', 'info');
    }
  } catch (err) {
    showToast(err.message || 'Gagal menyinkronkan transaksi offline.', 'error');
  }
  updateOfflineBadge();
}

function updateConnectionBadge() {
  const demo = isDemoMode();
  document.querySelectorAll('.connection-dot-indicator').forEach((dot) => {
    dot.className = demo
      ? 'connection-dot-indicator w-2 h-2 rounded-full bg-amber-500 shrink-0'
      : 'connection-dot-indicator w-2 h-2 rounded-full bg-emerald-500 shrink-0';
  });
  document.querySelectorAll('.connection-label-text').forEach((lbl) => {
    lbl.textContent = demo ? 'Mode Demo Lokal' : 'Terhubung Google Sheets';
  });
  const loginDemoHint = $('login-demo-hint');
  if (loginDemoHint) {
    loginDemoHint.classList.toggle('hidden', !demo);
  }
}

function saveSession(pin, role, actorLabel) {
  state.auth = { pin, role, actorLabel };
  try {
    sessionStorage.setItem(STORAGE_KEYS.SESSION_PIN, pin);
    sessionStorage.setItem(STORAGE_KEYS.SESSION_ROLE, role);
    sessionStorage.setItem(STORAGE_KEYS.SESSION_ACTOR, actorLabel);
  } catch (err) {
    // Abaikan error storage
  }
}

function clearSession() {
  api.logout();
  state.auth = { pin: '', role: '', actorLabel: '' };
  state.lastReceipt = null;
  state.periodWarning = '';
  state.centang.selection = {};
  state.adminData = null;
  state.view = 'login';
  closeDrawer();
  closeDynamicModal();
  closeReceiptModal();
  if (state.adminChart) {
    state.adminChart.destroy();
    state.adminChart = null;
  }
  try {
    sessionStorage.removeItem(STORAGE_KEYS.SESSION_PIN);
    sessionStorage.removeItem(STORAGE_KEYS.SESSION_ROLE);
    sessionStorage.removeItem(STORAGE_KEYS.SESSION_ACTOR);
    sessionStorage.removeItem(STORAGE_KEYS.SESSION_TOKEN);
    sessionStorage.removeItem('ekaskelas_admin_cache_v2');
  } catch (err) {
    // Abaikan error storage
  }
}

async function restoreSessionIfAny() {
  try {
    const savedPin = sessionStorage.getItem(STORAGE_KEYS.SESSION_PIN);
    const savedRole = sessionStorage.getItem(STORAGE_KEYS.SESSION_ROLE);
    const savedActor = sessionStorage.getItem(STORAGE_KEYS.SESSION_ACTOR);
    if (!savedPin || !savedRole) return false;
    setSessionToken(sessionStorage.getItem(STORAGE_KEYS.SESSION_TOKEN) || '');

    const cachedAdmin = readAdminCache();
    if (cachedAdmin) {
      state.auth = {
        pin: savedPin,
        role: cachedAdmin.role || savedRole,
        actorLabel: cachedAdmin.actorLabel || savedActor
      };
      state.adminData = cachedAdmin;
      state.view = 'admin';
      state.adminTab = 'dashboard';
      renderActiveView();
    }

    const data = await api.getAdminData(savedPin);
    state.auth = {
      pin: savedPin,
      role: data.role || savedRole,
      actorLabel: data.actorLabel || savedActor
    };
    state.adminData = data;
    writeAdminCache(data);
    state.view = 'admin';
    if (!cachedAdmin) {
      state.adminTab = 'dashboard';
    }
    return true;
  } catch (err) {
    clearSession();
    return false;
  }
}

/* ============================================================================
 * HEADER & VIEW SWITCHING
 * ============================================================================ */

function extractDisplayName(role, cfg, subRole = '') {
  if (role === 'Wali Kelas') {
    return String(cfg?.wali_kelas || '').trim() || state.auth.actorLabel || 'Wali Kelas';
  }
  if (subRole === 'Bendahara 2' && String(cfg?.bendahara_2 || '').trim()) {
    return String(cfg.bendahara_2).trim();
  }
  return String(cfg?.bendahara || '').trim() || state.auth.actorLabel || 'Bendahara Kelas';
}

function setSelectedLoginRole(role) {
  const normalized = ['Wali Kelas', 'Bendahara 2'].includes(role) ? role : 'Bendahara';
  state.selectedLoginRole = normalized;
  const isWali = normalized === 'Wali Kelas';
  const isBen2 = normalized === 'Bendahara 2';

  const roleSelect = $('input-login-role');
  if (roleSelect && roleSelect.value !== normalized) {
    roleSelect.value = normalized;
  }

  const labelPin = $('label-login-pin');
  if (labelPin) {
    labelPin.textContent = isWali
      ? 'Password Wali Kelas'
      : isBen2
        ? 'Password Bendahara 2'
        : 'Password Bendahara Kelas';
  }

  const badgeRole = $('badge-selected-role');
  if (badgeRole) {
    badgeRole.textContent = isWali
      ? 'Akun Wali Kelas'
      : isBen2
        ? 'Akun Bendahara 2'
        : 'Akun Bendahara';
    badgeRole.className = isWali ? 'status-pill badge-nontunai' : 'status-pill badge-lunas';
  }

  const submitText = $('btn-submit-login-text');
  if (submitText) {
    submitText.textContent = isWali
      ? 'Masuk sebagai Wali Kelas'
      : isBen2
        ? 'Masuk sebagai Bendahara 2'
        : 'Masuk';
  }

  const errorBox = $('login-error-box');
  if (errorBox) errorBox.classList.add('hidden');
}

function renderHeaderIdentity() {
  const isLoggedIn = Boolean(state.auth.pin && state.auth.role && state.adminData);
  const isBendahara = state.auth.role === 'Bendahara';
  const subRole = state.adminData?.subRole || state.auth.role;
  const tabTitles = {
    dashboard: 'Dashboard Eksekutif Kas Kelas',
    iuran: 'Manajemen Iuran & Data Siswa',
    centang: 'Centang Kas Mingguan',
    patungan: 'Patungan Kelas & Program Khusus',
    kas: 'Pengeluaran & Buku Kas Umum',
    audit: 'Panel Audit & Verifikasi Wali Kelas',
    laporan: 'Laporan, Cash Opname, & Cetak LPJ A4',
    pengaturan: isBendahara
      ? 'Pengaturan Kas & Identitas Bendahara'
      : 'Pengaturan Kelas & Identitas Wali Kelas'
  };

  if (isLoggedIn) {
    const cfg = state.adminData.config || DEFAULT_CONFIG_FALLBACK;
    const summary = state.adminData.summary || {};
    const displayName = extractDisplayName(state.auth.role, cfg, subRole);
    const pendingCount = Number(summary.pendingAuditCount) || 0;

    if ($('sidebar-class-pill')) $('sidebar-class-pill').textContent = cfg.nama_kelas || 'Kelas';
    if ($('sidebar-school-name')) $('sidebar-school-name').textContent = cfg.nama_sekolah || '-';
    if ($('sidebar-role-badge')) {
      $('sidebar-role-badge').textContent = isBendahara
        ? subRole === 'Bendahara 2'
          ? 'Bendahara 2'
          : 'Bendahara Kelas'
        : 'Wali Kelas';
    }
    if ($('sidebar-actor-name')) $('sidebar-actor-name').textContent = displayName;
    if ($('sidebar-user-initials')) {
      $('sidebar-user-initials').textContent = getInitials(displayName);
    }
    if ($('sidebar-settings-label')) {
      $('sidebar-settings-label').textContent = isBendahara
        ? 'Identitas Bendahara'
        : 'Identitas Wali Kelas';
    }
    if ($('topbar-page-title')) {
      $('topbar-page-title').textContent = tabTitles[state.adminTab] || 'Dashboard Kas';
    }
    if ($('topbar-period-meta')) {
      $('topbar-period-meta').textContent = `${cfg.nama_sekolah || '-'} • ${cfg.nama_kelas || '-'} • Semester ${cfg.semester || '-'} • Minggu ke-${summary.mingguAktif || 0}`;
    }

    const topbarActions = $('topbar-quick-actions');
    if (topbarActions) {
      if (isBendahara) {
        topbarActions.innerHTML = `
          <button id="btn-topbar-quick-expense" type="button" class="btn-expense !py-1.5 !px-3 !text-xs">
            <i data-lucide="minus-circle" class="w-3.5 h-3.5"></i>
            <span>Input Pengeluaran</span>
          </button>
          <button id="btn-topbar-quick-centang" type="button" class="btn-emerald !py-1.5 !px-3 !text-xs">
            <i data-lucide="list-checks" class="w-3.5 h-3.5"></i>
            <span>Centang Kas</span>
          </button>
        `;
        $('btn-topbar-quick-expense')?.addEventListener('click', () =>
          openKasFormModal('Pengeluaran', null)
        );
        $('btn-topbar-quick-centang')?.addEventListener('click', () => {
          state.adminTab = 'centang';
          renderAdminWorkspace();
        });
      } else {
        topbarActions.innerHTML = `
          <button id="btn-topbar-quick-audit" type="button" class="btn-emerald !py-1.5 !px-3 !text-xs">
            <i data-lucide="file-check-2" class="w-3.5 h-3.5"></i>
            <span>Audit Nota${pendingCount > 0 ? ` (${pendingCount})` : ''}</span>
          </button>
          <button id="btn-topbar-quick-lpj" type="button" class="btn-secondary !py-1.5 !px-3 !text-xs">
            <i data-lucide="printer" class="w-3.5 h-3.5"></i>
            <span>Cetak LPJ</span>
          </button>
        `;
        $('btn-topbar-quick-audit')?.addEventListener('click', () => {
          state.adminTab = 'audit';
          state.auditSubTab = 'pending';
          renderAdminWorkspace();
        });
        $('btn-topbar-quick-lpj')?.addEventListener('click', () => {
          state.adminTab = 'laporan';
          renderAdminWorkspace();
        });
      }
    }
  }

  updateConnectionBadge();
  updateOfflineBadge();
}

function renderActiveView() {
  const loginView = $('login-view');
  const adminView = $('admin-view');

  if (state.view === 'admin' && state.auth.pin && state.adminData) {
    loginView.classList.add('hidden');
    adminView.classList.remove('hidden');
    renderAdminWorkspace();
  } else {
    state.view = 'login';
    adminView.classList.add('hidden');
    loginView.classList.remove('hidden');
  }

  renderHeaderIdentity();
  refreshIcons();
}

async function applyAdminMutationResult(res, successMessage) {
  if (res && res.adminData) {
    state.adminData = res.adminData;
  } else if (state.auth.pin) {
    state.adminData = await api.getAdminData(state.auth.pin);
  }
  if (state.adminData) {
    writeAdminCache(state.adminData);
  }
  renderAdminWorkspace();
  if (state.drawerStudentId) {
    const stillExists = state.adminData?.students?.some(
      (s) => s.studentId === state.drawerStudentId
    );
    if (stillExists) renderIuranDrawerContent();
    else closeDrawer();
  }
  if (successMessage) showToast(successMessage, 'success');
}

/* ============================================================================
 * WORKSPACE PENGURUS — ROUTER TAB
 * ============================================================================ */

let extraTabsInstance = null;

function getExtraTabs() {
  if (!extraTabsInstance) {
    extraTabsInstance = createExtraTabs({
      $,
      state,
      refreshIcons,
      showToast,
      applyAdminMutationResult,
      openDynamicModal,
      closeDynamicModal,
      updateOfflineBadge,
      openKasFormModal,
      openReasonConfirmModal
    });
  }
  return extraTabsInstance;
}

function renderAdminCentangTab(root, data) {
  return getExtraTabs().renderAdminCentangTab(root, data);
}

function renderAdminPatunganTab(root, data) {
  return getExtraTabs().renderAdminPatunganTab(root, data);
}

function openEditIuranModal(tx, student) {
  return getExtraTabs().openEditIuranModal(tx, student);
}

function openDeletedStudentsModal(deletedStudents) {
  return getExtraTabs().openDeletedStudentsModal(deletedStudents);
}

function renderAdminWorkspace() {
  const data = state.adminData;
  if (!data) return;

  const pendingCount = (Number(data.summary?.pendingAuditCount) || 0) + (Number(data.summary?.rencanaCount) || 0);
  ['sidebar-pending-badge', 'mobile-pending-badge'].forEach((id) => {
    const badge = $(id);
    if (!badge) return;
    if (pendingCount > 0) {
      badge.textContent = String(pendingCount);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  });

  document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.adminTab);
  });

  renderHeaderIdentity();

  const root = $('admin-content-root');
  if (!root) return;

  if (state.adminTab === 'dashboard') renderAdminDashboard(root, data);
  else if (state.adminTab === 'iuran') renderAdminIuranTab(root, data);
  else if (state.adminTab === 'centang') renderAdminCentangTab(root, data);
  else if (state.adminTab === 'patungan') renderAdminPatunganTab(root, data);
  else if (state.adminTab === 'kas') renderAdminKasTab(root, data);
  else if (state.adminTab === 'audit') renderAdminAuditTab(root, data);
  else if (state.adminTab === 'laporan') renderAdminLaporanTab(root, data);
  else if (state.adminTab === 'pengaturan') renderAdminPengaturanTab(root, data);

  if (state.periodWarning) {
    root.insertAdjacentHTML(
      'afterbegin',
      `
      <div id="period-warning-banner" class="no-print mb-5 flex items-start justify-between gap-3 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-950">
        <div class="flex items-start gap-2.5">
          <i data-lucide="alert-triangle" class="w-4 h-4 text-amber-700 shrink-0 mt-0.5"></i>
          <div>
            <p class="font-semibold">Informasi Periode Buku Kas Aktif</p>
            <p class="mt-0.5 text-amber-900 leading-relaxed">${escapeHtml(state.periodWarning)}</p>
          </div>
        </div>
        <button id="btn-dismiss-period-warning" type="button" class="text-amber-700 hover:text-amber-950 p-1 cursor-pointer" title="Tutup peringatan">
          <i data-lucide="x" class="w-4 h-4"></i>
        </button>
      </div>
    `
    );
    $('btn-dismiss-period-warning')?.addEventListener('click', () => {
      state.periodWarning = '';
      $('period-warning-banner')?.remove();
    });
  }

  refreshIcons();
}

function buildCombinedActivity(data) {
  const studentMap = {};
  (data.students || []).forEach((s) => {
    studentMap[s.studentId] = s.namaLengkap;
  });

  const feed = [];
  (data.iuran || []).forEach((tx) => {
    const nama = studentMap[tx.studentId] || tx.studentId;
    feed.push({
      id: tx.trxId,
      tanggal: tx.tanggal,
      createdAt: tx.createdAt,
      arah: 'masuk',
      judul: `Iuran • ${nama}`,
      subjudul: tx.keterangan || 'Setoran iuran kas kelas',
      metode: tx.metode,
      nominal: Number(tx.nominalBayar) || 0,
      statusAudit: 'Disetujui'
    });
  });

  (data.kas || []).forEach((k) => {
    if (k.statusAudit === 'Ditolak' || k.statusAudit === 'Rencana' || k.statusAudit === 'Rencana Disetujui') return;
    feed.push({
      id: k.kasId,
      tanggal: k.tanggal,
      createdAt: k.createdAt,
      arah: k.jenis === 'Pemasukan Lain' ? 'masuk' : k.jenis === 'Mutasi Kas' ? 'mutasi' : 'keluar',
      judul: k.uraian,
      subjudul: `${k.jenis} • ${k.kategori}`,
      metode: k.metode,
      nominal: Number(k.nominal) || 0,
      statusAudit: k.statusAudit
    });
  });

  return feed.sort(
    (a, b) =>
      String(b.tanggal).localeCompare(String(a.tanggal)) ||
      String(b.createdAt).localeCompare(String(a.createdAt))
  );
}

/* ============================================================================
 * TAB 1: DASHBOARD BENTO GRID ASIMETRIS
 * ============================================================================ */

function renderAdminDashboard(root, data) {
  const summary = data.summary || {};
  const cfg = data.config || DEFAULT_CONFIG_FALLBACK;
  const opname = calculateCashOpname(summary);
  const isBendahara = state.auth.role === 'Bendahara';
  const subRole = data.subRole || state.auth.role;
  const combinedFeed = buildCombinedActivity(data).slice(0, 8);
  const activePersonName = extractDisplayName(state.auth.role, cfg, subRole);
  const activePersonSubId = isBendahara
    ? subRole === 'Bendahara 2'
      ? cfg.nis_bendahara_2
        ? `NIS ${cfg.nis_bendahara_2}`
        : 'Bendahara 2'
      : cfg.nis_bendahara
        ? `NIS ${cfg.nis_bendahara}`
        : 'NIS belum diatur'
    : cfg.nip_wali_kelas
      ? `NIP ${cfg.nip_wali_kelas}`
      : 'NIP belum diatur';
  const partnerSummary = isBendahara
    ? `Wali Kelas: ${cfg.wali_kelas || 'Belum diatur'}`
    : `Bendahara: ${cfg.bendahara || 'Belum diatur'}${cfg.bendahara_2 ? ` & ${cfg.bendahara_2}` : ''}`;

  const quickActionsHtml = isBendahara
    ? `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button id="btn-dash-catat-keluar" type="button" class="btn-expense w-full">
          <i data-lucide="minus-circle" class="w-4 h-4"></i>
          <span>Input Pengeluaran</span>
        </button>
        <button id="btn-dash-centang-kas" type="button" class="btn-emerald w-full">
          <i data-lucide="list-checks" class="w-4 h-4"></i>
          <span>Centang Kas Mingguan</span>
        </button>
      </div>
      <div class="grid grid-cols-3 gap-2 mt-2">
        <button id="btn-dash-catat-iuran" type="button" class="btn-secondary w-full !text-xs !px-2">
          <i data-lucide="plus-circle" class="w-3.5 h-3.5 text-[#0D6E5C]"></i>
          <span>Iuran Satuan</span>
        </button>
        <button id="btn-dash-mutasi-dompet" type="button" class="btn-secondary w-full !text-xs !px-2">
          <i data-lucide="arrow-left-right" class="w-3.5 h-3.5 text-sky-700"></i>
          <span>Mutasi Dompet</span>
        </button>
        <button id="btn-dash-next-week" type="button" class="btn-secondary w-full !text-xs !px-2">
          <i data-lucide="calendar-plus" class="w-3.5 h-3.5 text-[#0D6E5C]"></i>
          <span>+1 Mg (${escapeHtml(String((summary.mingguAktif || 0) + 1))})</span>
        </button>
      </div>
    `
    : `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button id="btn-dash-goto-audit" type="button" class="btn-emerald w-full">
          <i data-lucide="file-check-2" class="w-4 h-4"></i>
          <span>Tinjau Audit (${escapeHtml(String(summary.pendingAuditCount || 0))})</span>
        </button>
        <button id="btn-dash-goto-lpj" type="button" class="btn-primary w-full">
          <i data-lucide="printer" class="w-4 h-4"></i>
          <span>Laporan &amp; Cetak LPJ</span>
        </button>
      </div>
      <div class="grid grid-cols-2 gap-2 mt-2">
        <button id="btn-dash-goto-kas-readonly" type="button" class="btn-secondary w-full !text-xs">
          <i data-lucide="book-open" class="w-3.5 h-3.5 text-slate-600"></i>
          <span>Buku Kas</span>
        </button>
        <button id="btn-dash-goto-siswa-wali" type="button" class="btn-secondary w-full !text-xs">
          <i data-lucide="users" class="w-3.5 h-3.5 text-slate-600"></i>
          <span>Kelola Data Siswa</span>
        </button>
      </div>
    `;

  const feedHtml =
    combinedFeed.length > 0
      ? combinedFeed
          .map((item) => {
            const isIn = item.arah === 'masuk';
            const isMutasi = item.arah === 'mutasi';
            const iconBg = isIn
              ? 'bg-emerald-50 border-emerald-200 text-[#0D6E5C]'
              : isMutasi
                ? 'bg-sky-50 border-sky-200 text-sky-700'
                : 'bg-rose-50 border-rose-200 text-rose-700';
            const iconName = isIn ? 'arrow-down-left' : isMutasi ? 'arrow-left-right' : 'arrow-up-right';
            const amtColor = isIn ? 'text-[#0D6E5C]' : isMutasi ? 'text-sky-700' : 'text-rose-700';
            const sign = isIn ? '+' : isMutasi ? '' : '-';
            return `
              <div class="py-3 flex items-center justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${iconBg}">
                    <i data-lucide="${iconName}" class="w-4 h-4"></i>
                  </div>
                  <div class="min-w-0">
                    <div class="flex items-center gap-2">
                      <p class="text-xs font-semibold text-slate-900 truncate">${escapeHtml(item.judul)}</p>
                      ${item.statusAudit === 'Pending' ? '<span class="status-pill badge-pending !text-[10px] !py-0 !px-1.5">Pending</span>' : ''}
                    </div>
                    <p class="font-mono-num text-[11px] text-slate-400 truncate mt-0.5">
                      ${escapeHtml(formatTimestampIndo(item.createdAt || item.tanggal))} • ${escapeHtml(item.metode)}
                    </p>
                  </div>
                </div>
                <span class="font-mono-num text-xs font-semibold whitespace-nowrap ${amtColor}">
                  ${sign}${escapeHtml(formatRupiah(item.nominal))}
                </span>
              </div>
            `;
          })
          .join('')
      : `<p class="text-xs text-slate-400 py-8 text-center">Belum ada transaksi tercatat.</p>`;

  const totalSiswa = Math.max(1, Number(summary.jumlahSiswaTotal) || 0);
  const pctLunas = Math.round(((summary.jumlahLunas || 0) / totalSiswa) * 1000) / 10;
  const pctKurang = Math.round(((summary.jumlahKurang || 0) / totalSiswa) * 1000) / 10;
  const pctTunggak = Math.round(((summary.jumlahMenunggak || 0) / totalSiswa) * 1000) / 10;
  const pctExempt = Math.max(0, 100 - pctLunas - pctKurang - pctTunggak);
  const netPeriode =
    (summary.totalIuran || 0) + (summary.totalPemasukanLain || 0) - (summary.totalPengeluaran || 0);

  const compliancePct = Math.min(100, Math.max(0, Number(summary.persentaseKepatuhan) || 0));
  const ringRadius = 25;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc - (compliancePct / 100) * ringCirc;

  root.innerHTML = `
    <div class="space-y-5">
      <!-- Executive Account Banner -->
      <div class="surface-card px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div class="flex items-center gap-3.5 min-w-0">
          <div class="profile-avatar-lg">${escapeHtml(getInitials(activePersonName))}</div>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="status-pill ${isBendahara ? 'badge-lunas' : 'badge-nontunai'}">
                ${isBendahara ? (subRole === 'Bendahara 2' ? 'Akun Bendahara 2' : 'Akun Bendahara Kelas') : 'Akun Wali Kelas'}
              </span>
              <span class="font-mono-num text-[11px] text-slate-500">${escapeHtml(activePersonSubId)}</span>
              <span class="font-mono-num text-[11px] text-slate-500">• ${escapeHtml(cfg.nama_sekolah || '')} (Sem. ${escapeHtml(cfg.semester || '-')})</span>
            </div>
            <h2 class="text-base sm:text-lg font-bold text-slate-900 truncate mt-0.5">
              ${escapeHtml(activePersonName)}
            </h2>
            <p class="text-xs text-slate-500 truncate">
              ${escapeHtml(partnerSummary)}${cfg.info_rekening ? ` • Pembayaran: ${escapeHtml(cfg.info_rekening)}` : ''}
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <button id="btn-dash-open-profile" type="button" class="btn-secondary !text-xs">
            <i data-lucide="user-cog" class="w-3.5 h-3.5 text-slate-600"></i>
            <span>${isBendahara ? 'Setelan Identitas Bendahara' : 'Setelan Identitas Wali Kelas'}</span>
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <!-- Kiri Atas (60% -> 7 cols): Kartu Brankas Saldo Utama -->
        <div class="lg:col-span-7 surface-card-hero p-6 flex flex-col justify-between">
          <div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[11px] font-semibold uppercase tracking-widest text-emerald-300/90">
                Posisi Saldo Kas • ${escapeHtml(cfg.nama_kelas || '')}
              </span>
              <span class="font-mono-num text-xs px-2.5 py-1 rounded-lg bg-slate-900/75 text-slate-200 border border-slate-700/80">
                Minggu ke-${escapeHtml(String(summary.mingguAktif || 0))} • ${escapeHtml(formatRupiah(summary.tarifMingguan || 0))}/mg
              </span>
            </div>

            <div class="mt-4 flex flex-wrap items-baseline justify-between gap-3">
              <p class="font-mono-num text-3xl sm:text-4xl font-semibold tracking-tight text-white">
                ${escapeHtml(formatRupiah(opname.saldoTotal))}
              </p>
              <span class="font-mono-num text-xs px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Mutasi Periode ${netPeriode >= 0 ? '+' : ''}${escapeHtml(formatRupiah(netPeriode))}
              </span>
            </div>

            ${
              opname.pendingPengeluaranTotal > 0
                ? `
              <p class="font-mono-num text-[11px] text-amber-300/95 mt-1.5">
                Saldo Terverifikasi Wali Kelas: ${escapeHtml(formatRupiah(opname.saldoTerverifikasi))} (terdapat ${escapeHtml(formatRupiah(opname.pendingPengeluaranTotal))} pengeluaran Pending)
              </p>
            `
                : ''
            }

            <!-- 2 Dimensional Sub-Wallet Cards: Tunai vs Non-Tunai -->
            <div class="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="rounded-xl bg-slate-900/70 border border-slate-700/80 p-3.5">
                <div class="flex items-center justify-between text-xs text-slate-300">
                  <span class="inline-flex items-center gap-1.5 font-medium">
                    <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
                    <span>Kas Tunai (Fisik)</span>
                  </span>
                  <span class="font-mono-num text-[11px] text-emerald-300">${opname.proporsiTunaiPct}%</span>
                </div>
                <p class="font-mono-num text-lg font-semibold ${opname.saldoTunai < 0 ? 'text-rose-300' : 'text-white'} mt-1">
                  ${escapeHtml(formatRupiah(opname.saldoTunai))}
                </p>
              </div>

              <div class="rounded-xl bg-slate-900/70 border border-slate-700/80 p-3.5">
                <div class="flex items-center justify-between text-xs text-slate-300">
                  <span class="inline-flex items-center gap-1.5 font-medium">
                    <span class="w-2 h-2 rounded-full bg-sky-400"></span>
                    <span>Rekening / Transfer-QRIS</span>
                  </span>
                  <span class="font-mono-num text-[11px] text-sky-300">${opname.proporsiNonTunaiPct}%</span>
                </div>
                <p class="font-mono-num text-lg font-semibold ${opname.saldoNonTunai < 0 ? 'text-rose-300' : 'text-white'} mt-1">
                  ${escapeHtml(formatRupiah(opname.saldoNonTunai))}
                </p>
              </div>
            </div>

            <div class="mt-3.5">
              <div class="w-full h-2 rounded-full bg-slate-800 overflow-hidden flex">
                <div class="h-full bg-emerald-400 transition-all duration-300" style="width: ${opname.proporsiTunaiPct}%;"></div>
                <div class="h-full bg-sky-400 transition-all duration-300" style="width: ${opname.proporsiNonTunaiPct}%;"></div>
              </div>
            </div>
          </div>

          <div class="mt-6 pt-4 border-t border-slate-800/90 grid grid-cols-3 divide-x divide-slate-800 text-xs">
            <div class="pr-3">
              <p class="text-slate-400">Iuran Siswa</p>
              <p class="font-mono-num text-sm font-semibold text-white mt-0.5">+${escapeHtml(formatRupiah(summary.totalIuran || 0))}</p>
            </div>
            <div class="px-3">
              <p class="text-slate-400">Pemasukan Lain</p>
              <p class="font-mono-num text-sm font-semibold text-white mt-0.5">+${escapeHtml(formatRupiah(summary.totalPemasukanLain || 0))}</p>
            </div>
            <div class="pl-3">
              <p class="text-slate-400">Pengeluaran Kas</p>
              <p class="font-mono-num text-sm font-semibold text-rose-300 mt-0.5">-${escapeHtml(formatRupiah(summary.totalPengeluaran || 0))}</p>
            </div>
          </div>
        </div>

        <!-- Kanan Atas (40% -> 5 cols): Panel Aksi Cepat & Ringkasan Kepatuhan -->
        <div class="lg:col-span-5 surface-card p-6 flex flex-col justify-between gap-4">
          <div>
            <div class="flex items-center justify-between mb-3">
              <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-500">
                ${isBendahara ? 'Operasional Cepat Bendahara' : 'Kontrol Cepat Wali Kelas'}
              </h2>
              <span class="font-mono-num text-[11px] text-slate-400">${escapeHtml(String(summary.jumlahSiswaAktif || 0))} Siswa Aktif</span>
            </div>
            ${quickActionsHtml}
          </div>

          <div class="pt-4 border-t border-slate-200 space-y-3">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-3">
                <div class="relative w-14 h-14 shrink-0">
                  <svg class="w-14 h-14 -rotate-90" viewBox="0 0 60 60">
                    <circle cx="30" cy="30" r="${ringRadius}" stroke="#E2E8F0" stroke-width="5.5" fill="none" />
                    <circle
                      cx="30"
                      cy="30"
                      r="${ringRadius}"
                      stroke="#0D6E5C"
                      stroke-width="5.5"
                      stroke-linecap="round"
                      fill="none"
                      stroke-dasharray="${ringCirc.toFixed(2)}"
                      stroke-dashoffset="${ringOffset.toFixed(2)}"
                    />
                  </svg>
                  <span class="absolute inset-0 flex items-center justify-center font-mono-num text-[11px] font-bold text-slate-900">
                    ${escapeHtml(String(Math.round(compliancePct)))}%
                  </span>
                </div>
                <div>
                  <p class="text-xs text-slate-500">Realisasi Iuran</p>
                  <p class="font-mono-num text-lg font-bold text-[#0D6E5C]">
                    ${escapeHtml(String(summary.persentaseKepatuhan ?? 0))}%
                  </p>
                </div>
              </div>

              <div class="text-right">
                <p class="text-xs text-slate-500">Total Tunggakan</p>
                <p class="font-mono-num text-lg font-bold ${summary.totalTunggakanAktif > 0 ? 'text-rose-700' : 'text-[#0D6E5C]'}">
                  ${escapeHtml(formatRupiah(summary.totalTunggakanAktif || 0))}
                </p>
              </div>
            </div>

            <!-- Multi-segment Compliance Bar -->
            <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden flex">
              <div class="h-full bg-[#0D6E5C]" style="width: ${pctLunas}%;" title="Lunas"></div>
              <div class="h-full bg-amber-500" style="width: ${pctKurang}%;" title="Kurang"></div>
              <div class="h-full bg-rose-600" style="width: ${pctTunggak}%;" title="Menunggak"></div>
              <div class="h-full bg-slate-300" style="width: ${pctExempt}%;" title="Dispensasi/Pindah"></div>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <span class="status-pill badge-lunas font-mono-num">Lunas: ${summary.jumlahLunas || 0}</span>
              <span class="status-pill badge-kurang font-mono-num">Kurang: ${summary.jumlahKurang || 0}</span>
              <span class="status-pill badge-menunggak font-mono-num">Menunggak: ${summary.jumlahMenunggak || 0}</span>
              <span class="status-pill badge-netral font-mono-num">Bebas/Pindah: ${summary.jumlahDispensasiPindah || 0}</span>
            </div>
          </div>

          ${
            (summary.pendingAuditCount || 0) > 0
              ? `
            <button id="btn-dash-pending-banner" type="button" class="w-full text-left rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-amber-100/70 transition-colors cursor-pointer">
              <div class="flex items-center gap-2 text-xs text-amber-900">
                <i data-lucide="clock" class="w-4 h-4 text-amber-700 shrink-0"></i>
                <span><strong class="font-mono-num">${escapeHtml(String(summary.pendingAuditCount))}</strong> pengeluaran menunggu persetujuan Wali Kelas</span>
              </div>
              <i data-lucide="chevron-right" class="w-4 h-4 text-amber-700 shrink-0"></i>
            </button>
          `
              : ''
          }
          ${
            (summary.rencanaCount || 0) > 0
              ? `
            <button id="btn-dash-rencana-banner" type="button" class="w-full text-left rounded-xl bg-sky-50 border border-sky-200 px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-sky-100/70 transition-colors cursor-pointer">
              <div class="flex items-center gap-2 text-xs text-sky-900">
                <i data-lucide="clipboard-list" class="w-4 h-4 text-sky-700 shrink-0"></i>
                <span><strong class="font-mono-num">${escapeHtml(String(summary.rencanaCount))}</strong> pengajuan Rencana Belanja / Kasbon</span>
              </div>
              <i data-lucide="chevron-right" class="w-4 h-4 text-sky-700 shrink-0"></i>
            </button>
          `
              : ''
          }
          ${
            (summary.rejectedAuditCount || 0) > 0
              ? `
            <button id="btn-dash-rejected-banner" type="button" class="w-full text-left rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-rose-100/70 transition-colors cursor-pointer">
              <div class="flex items-center gap-2 text-xs text-rose-900">
                <i data-lucide="alert-triangle" class="w-4 h-4 text-rose-700 shrink-0"></i>
                <span><strong class="font-mono-num">${escapeHtml(String(summary.rejectedAuditCount))}</strong> pengeluaran ditolak — klik untuk perbaiki</span>
              </div>
              <i data-lucide="chevron-right" class="w-4 h-4 text-rose-700 shrink-0"></i>
            </button>
          `
              : ''
          }
        </div>
      </div>

      <!-- Bawah: Grafik Arus Kas & Aktivitas Mutasi Terakhir -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div class="lg:col-span-7 surface-card p-6">
          <div class="flex items-center justify-between mb-4">
            <div>
              <h2 class="text-sm font-bold text-slate-900">Grafik Arus Kas Bulanan</h2>
              <p class="text-xs text-slate-500">Perbandingan penerimaan kas masuk vs pengeluaran kelas</p>
            </div>
            <span class="font-mono-num text-[11px] px-2.5 py-1 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
              ${escapeHtml(String((data.cashflowMonthly || []).length))} Periode
            </span>
          </div>
          <div class="h-64 relative">
            <canvas id="admin-cashflow-chart"></canvas>
            <div id="admin-chart-empty" class="hidden absolute inset-0 flex items-center justify-center text-xs text-slate-400">
              Belum ada data arus kas bulanan.
            </div>
          </div>
        </div>

        <div class="lg:col-span-5 surface-card p-6">
          <div class="flex items-center justify-between mb-2">
            <div>
              <h2 class="text-sm font-bold text-slate-900">Mutasi Kas Terakhir</h2>
              <p class="text-xs text-slate-500">8 transaksi iuran &amp; pengeluaran terbaru</p>
            </div>
            <button id="btn-dash-view-all-kas" type="button" class="text-xs font-semibold text-[#0D6E5C] hover:underline cursor-pointer">
              Buku Kas →
            </button>
          </div>
          <div class="divide-y divide-slate-100">
            ${feedHtml}
          </div>
        </div>
      </div>
    </div>
  `;

  state.adminChart = renderCashflowBarChart(
    $('admin-cashflow-chart'),
    $('admin-chart-empty'),
    data.cashflowMonthly || [],
    state.adminChart
  );

  $('btn-dash-open-profile')?.addEventListener('click', () => {
    state.adminTab = 'pengaturan';
    renderAdminWorkspace();
  });

  $('btn-dash-view-all-kas')?.addEventListener('click', () => {
    state.adminTab = 'kas';
    renderAdminWorkspace();
  });

  $('btn-dash-catat-iuran')?.addEventListener('click', () => {
    state.adminTab = 'iuran';
    renderAdminWorkspace();
    setTimeout(() => $('admin-iuran-search')?.focus(), 50);
  });

  $('btn-dash-centang-kas')?.addEventListener('click', () => {
    state.adminTab = 'centang';
    renderAdminWorkspace();
  });
  $('btn-dash-mutasi-dompet')?.addEventListener('click', () =>
    openKasFormModal('Mutasi Kas', null)
  );
  $('btn-dash-catat-keluar')?.addEventListener('click', () => openKasFormModal('Pengeluaran', null));
  $('btn-dash-catat-masuk-lain')?.addEventListener('click', () =>
    openKasFormModal('Pemasukan Lain', null)
  );

  $('btn-dash-next-week')?.addEventListener('click', async () => {
    const nextW = (summary.mingguAktif || 0) + 1;
    const btn = $('btn-dash-next-week');
    btn.disabled = true;
    try {
      const res = await api.incrementMingguAktif(state.auth.pin, {
        alasan: `Aktivasi tagihan minggu ke-${nextW}`
      });
      await applyAdminMutationResult(res, `Minggu aktif diperbarui menjadi Minggu ke-${nextW}.`);
    } catch (err) {
      showToast(err.message || 'Gagal menambah minggu aktif.', 'error');
      btn.disabled = false;
    }
  });

  $('btn-dash-goto-audit')?.addEventListener('click', () => {
    state.adminTab = 'audit';
    state.auditSubTab = 'pending';
    renderAdminWorkspace();
  });

  $('btn-dash-goto-lpj')?.addEventListener('click', () => {
    state.adminTab = 'laporan';
    renderAdminWorkspace();
  });

  $('btn-dash-goto-kas-readonly')?.addEventListener('click', () => {
    state.adminTab = 'kas';
    renderAdminWorkspace();
  });
  $('btn-dash-goto-siswa-wali')?.addEventListener('click', () => {
    state.adminTab = 'iuran';
    renderAdminWorkspace();
  });
  $('btn-dash-rencana-banner')?.addEventListener('click', () => {
    state.adminTab = 'audit';
    state.auditSubTab = 'pending';
    renderAdminWorkspace();
  });

  $('btn-dash-pending-banner')?.addEventListener('click', () => {
    state.adminTab = 'audit';
    state.auditSubTab = 'pending';
    renderAdminWorkspace();
  });

  $('btn-dash-rejected-banner')?.addEventListener('click', () => {
    state.adminTab = 'kas';
    state.kasFilterAudit = 'Ditolak';
    renderAdminWorkspace();
  });
}

function renderCashflowBarChart(canvas, emptyEl, series, prevInstance) {
  if (!canvas || !window.Chart) return prevInstance;

  if (!series || series.length === 0) {
    if (emptyEl) emptyEl.classList.remove('hidden');
    if (prevInstance) prevInstance.destroy();
    return null;
  }

  if (emptyEl) emptyEl.classList.add('hidden');
  const labels = series.map((item) => getMonthLabelIndo(item.periode));
  const dataMasuk = series.map((item) => Number(item.masuk) || 0);
  const dataKeluar = series.map((item) => Number(item.keluar) || 0);

  if (prevInstance) prevInstance.destroy();

  return new window.Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Dana Masuk',
          data: dataMasuk,
          backgroundColor: '#0D6E5C',
          borderRadius: 6,
          barPercentage: 0.68,
          categoryPercentage: 0.72
        },
        {
          label: 'Pengeluaran',
          data: dataKeluar,
          backgroundColor: '#E11D48',
          borderRadius: 6,
          barPercentage: 0.68,
          categoryPercentage: 0.72
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            boxWidth: 10,
            boxHeight: 10,
            usePointStyle: true,
            pointStyle: 'rectRounded',
            color: '#475569',
            font: { family: '"Plus Jakarta Sans", sans-serif', size: 11, weight: '600' }
          }
        },
        tooltip: {
          backgroundColor: '#0F172A',
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${formatRupiah(ctx.parsed.y)}`
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#64748B', font: { family: '"IBM Plex Mono", monospace', size: 11 } }
        },
        y: {
          beginAtZero: true,
          border: { display: false },
          grid: { color: '#F1F5F9' },
          ticks: {
            color: '#64748B',
            font: { family: '"IBM Plex Mono", monospace', size: 11 },
            callback: (val) => formatCompactRupiah(val)
          }
        }
      }
    }
  });
}

/* ============================================================================
 * TAB 2: IURAN & MANAJEMEN SISWA + SLIDE-OVER DRAWER
 * ============================================================================ */

function getFilteredStudents(students) {
  return (students || []).filter((s) => {
    if (state.iuranFilter === 'Menunggak' && s.statusBayar !== 'Menunggak') return false;
    if (state.iuranFilter === 'Kurang' && s.statusBayar !== 'Kurang') return false;
    if (state.iuranFilter === 'Lunas' && s.statusBayar !== 'Lunas') return false;
    if (
      state.iuranFilter === 'Exempt' &&
      s.statusBayar !== 'Dispensasi' &&
      s.statusBayar !== 'Pindah'
    ) {
      return false;
    }

    if (state.iuranSearch) {
      const q = state.iuranSearch.toLowerCase();
      const hay = `${s.namaLengkap} ${s.nisn} ${s.studentId}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderAdminIuranTab(root, data) {
  const students = data.students || [];
  const deletedStudents = data.deletedStudents || [];
  const cfg = data.config || DEFAULT_CONFIG_FALLBACK;
  const summary = data.summary || {};
  const isBendahara = state.auth.role === 'Bendahara';
  const filtered = getFilteredStudents(students);

  const counts = {
    ALL: students.length,
    Menunggak: summary.jumlahMenunggak || 0,
    Kurang: summary.jumlahKurang || 0,
    Lunas: summary.jumlahLunas || 0,
    Exempt: summary.jumlahDispensasiPindah || 0
  };

  root.innerHTML = `
    <div class="surface-card overflow-hidden">
      <div class="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 class="text-base font-bold text-slate-900">Daftar Iuran &amp; Data Siswa</h2>
          <p class="text-xs text-slate-500 mt-0.5">
            Klik baris siswa untuk membuka Slide-Over Drawer detail setoran. Tambah, edit, impor, atau pulihkan siswa tersedia untuk Bendahara &amp; Wali Kelas.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          ${
            deletedStudents.length > 0
              ? `
            <button id="btn-restore-siswa-list" type="button" class="btn-secondary !text-xs">
              <i data-lucide="archive-restore" class="w-3.5 h-3.5 text-amber-700"></i>
              <span>Arsip Terhapus (${deletedStudents.length})</span>
            </button>
          `
              : ''
          }
          <button id="btn-bulk-import-siswa" type="button" class="btn-secondary !text-xs">
            <i data-lucide="upload" class="w-3.5 h-3.5"></i>
            <span>Impor Siswa</span>
          </button>
          <button id="btn-add-siswa" type="button" class="btn-primary !text-xs">
            <i data-lucide="user-plus" class="w-3.5 h-3.5"></i>
            <span>Tambah Siswa</span>
          </button>
        </div>
      </div>

      <div class="p-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div class="relative flex-1 max-w-md">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"></i>
          <input
            id="admin-iuran-search"
            type="text"
            value="${escapeHtml(state.iuranSearch)}"
            placeholder="Cari nama siswa, NISN, atau ID (SIS-001)..."
            class="input-field !pl-9 !py-2"
          />
        </div>

        <div class="segmented-control flex-wrap" id="admin-iuran-filters">
          <button type="button" data-filter="ALL" class="segmented-btn ${state.iuranFilter === 'ALL' ? 'active' : ''}">Semua (${counts.ALL})</button>
          <button type="button" data-filter="Menunggak" class="segmented-btn ${state.iuranFilter === 'Menunggak' ? 'active' : ''}">Menunggak (${counts.Menunggak})</button>
          <button type="button" data-filter="Kurang" class="segmented-btn ${state.iuranFilter === 'Kurang' ? 'active' : ''}">Kurang (${counts.Kurang})</button>
          <button type="button" data-filter="Lunas" class="segmented-btn ${state.iuranFilter === 'Lunas' ? 'active' : ''}">Lunas (${counts.Lunas})</button>
          <button type="button" data-filter="Exempt" class="segmented-btn ${state.iuranFilter === 'Exempt' ? 'active' : ''}">Dispensasi/Pindah (${counts.Exempt})</button>
        </div>
      </div>

      <div class="overflow-x-auto">
        <table class="ledger-table table-cards">
          <thead>
            <tr>
              <th>Siswa</th>
              <th>Status &amp; Mulai</th>
              <th>Sudah Bayar</th>
              <th>Tunggakan</th>
              <th>Status Iuran</th>
              <th class="text-right">Aksi</th>
            </tr>
          </thead>
          <tbody id="admin-iuran-tbody">
            ${
              filtered.length === 0
                ? `
              <tr>
                <td colspan="6" class="text-center text-sm text-slate-400 py-10">
                  Tidak ada siswa yang sesuai dengan filter pencarian.
                </td>
              </tr>
            `
                : filtered
                    .map((s) => {
                      const canWa =
                        (s.statusBayar === 'Menunggak' || s.statusBayar === 'Kurang') &&
                        Boolean(s.noWa);
                      const waUrl = canWa ? buildWhatsAppReminderUrl(s, cfg) : '';
                      const payPct =
                        s.kewajibanTotal > 0
                          ? Math.min(100, Math.round((s.totalBayar / s.kewajibanTotal) * 100))
                          : 100;
                      const barCls =
                        s.statusBayar === 'Lunas'
                          ? 'bg-[#0D6E5C]'
                          : s.statusBayar === 'Kurang'
                            ? 'bg-amber-500'
                            : s.statusBayar === 'Menunggak'
                              ? 'bg-red-600'
                              : 'bg-slate-300';

                      return `
                        <tr class="student-row cursor-pointer" data-student-id="${escapeHtml(s.studentId)}">
                          <td data-label="">
                            <div class="flex items-center gap-3 text-left">
                              <span class="student-avatar">${escapeHtml(getInitials(s.namaLengkap))}</span>
                              <div class="min-w-0">
                                <div class="font-semibold text-slate-900 truncate">${escapeHtml(s.namaLengkap)}</div>
                                <div class="font-mono-num text-[11px] text-slate-500 mt-0.5">
                                  ${escapeHtml(s.studentId)} • NISN ${escapeHtml(s.nisn || '-')} • ${escapeHtml(s.gender)}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td data-label="Status">
                            <div>
                              <div class="text-xs font-medium text-slate-700">${escapeHtml(s.status)}</div>
                              <div class="font-mono-num text-[11px] text-slate-400">
                                ${s.mingguMulai > 1 ? `Masuk Mg ke-${s.mingguMulai} (${s.mingguWajib} mg wajib)` : `${s.mingguWajib} mg wajib`}
                              </div>
                            </div>
                          </td>
                          <td data-label="Sudah Bayar">
                            <div>
                              <div class="font-mono-num text-xs font-semibold text-slate-900">
                                ${escapeHtml(formatRupiah(s.totalBayar))}
                              </div>
                              <div class="flex items-center md:justify-start justify-end gap-2 mt-1">
                                <div class="w-16 h-1.5 rounded-full bg-slate-100 overflow-hidden shrink-0">
                                  <div class="h-full ${barCls}" style="width: ${payPct}%;"></div>
                                </div>
                                <span class="font-mono-num text-[11px] text-slate-500">
                                  ${escapeHtml(String(s.mingguTerbayar))} mg${s.cicilanTerkumpul > 0 ? `+` : ''}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td data-label="Tunggakan">
                            <div>
                              <div class="font-mono-num text-xs font-semibold ${s.tunggakanNominal > 0 ? 'text-red-700' : 'text-[#0D6E5C]'}">
                                ${escapeHtml(formatRupiah(s.tunggakanNominal))}
                              </div>
                              <div class="font-mono-num text-[11px] text-slate-500">
                                ${s.tunggakanNominal > 0 ? `${escapeHtml(String(s.tunggakanMinggu))} minggu` : 'Terpenuhi'}
                              </div>
                            </div>
                          </td>
                          <td data-label="Ket.">${getStatusPillHtml(s.statusBayar)}</td>
                          <td data-label="" class="text-right whitespace-nowrap" data-no-row-click="true">
                            <div class="inline-flex items-center justify-end gap-1.5">
                              ${
                                waUrl
                                  ? `
                                <a
                                  href="${escapeHtml(waUrl)}"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  class="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-emerald-200 bg-emerald-50 text-[#0D6E5C] hover:bg-emerald-100 transition-colors"
                                  title="Kirim Pengingat WhatsApp (${escapeHtml(s.noWa)})"
                                >
                                  <i data-lucide="message-circle" class="w-4 h-4"></i>
                                </a>
                              `
                                  : ''
                              }
                              <button
                                type="button"
                                class="btn-open-drawer btn-secondary !py-1.5 !px-2.5 !text-xs"
                                data-student-id="${escapeHtml(s.studentId)}"
                              >
                                <i data-lucide="${isBendahara ? 'plus' : 'eye'}" class="w-3.5 h-3.5"></i>
                                <span>${isBendahara ? 'Iuran' : 'Detail'}</span>
                              </button>
                              <button
                                type="button"
                                class="btn-edit-siswa p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                data-student-id="${escapeHtml(s.studentId)}"
                                title="Edit Data Siswa"
                              >
                                <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                              </button>
                              <button
                                type="button"
                                class="btn-delete-siswa p-1.5 rounded-lg border border-slate-200 text-red-600 hover:bg-red-50 cursor-pointer"
                                data-student-id="${escapeHtml(s.studentId)}"
                                title="Hapus Siswa (Soft Delete)"
                              >
                                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                              </button>
                            </div>
                          </td>
                        </tr>
                      `;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  $('admin-iuran-search')?.addEventListener('input', (e) => {
    state.iuranSearch = String(e.target.value || '').trim();
    const pos = e.target.selectionStart;
    renderAdminIuranTab(root, data);
    refreshIcons();
    const input = $('admin-iuran-search');
    if (input) {
      input.focus();
      input.setSelectionRange(pos, pos);
    }
  });

  $('admin-iuran-filters')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-filter]');
    if (!btn) return;
    state.iuranFilter = btn.dataset.filter;
    renderAdminIuranTab(root, data);
    refreshIcons();
  });

  $('btn-add-siswa')?.addEventListener('click', () => openSiswaFormModal(null));
  $('btn-bulk-import-siswa')?.addEventListener('click', openBulkImportSiswaModal);
  $('btn-restore-siswa-list')?.addEventListener('click', () => openDeletedStudentsModal(deletedStudents));

  $('admin-iuran-tbody')?.addEventListener('click', (e) => {
    const editBtn = e.target.closest('.btn-edit-siswa');
    if (editBtn) {
      e.stopPropagation();
      const s = students.find((x) => x.studentId === editBtn.dataset.studentId);
      if (s) openSiswaFormModal(s);
      return;
    }

    const delBtn = e.target.closest('.btn-delete-siswa');
    if (delBtn) {
      e.stopPropagation();
      const s = students.find((x) => x.studentId === delBtn.dataset.studentId);
      if (s) openDeleteSiswaModal(s);
      return;
    }

    const drawerBtn = e.target.closest('.btn-open-drawer');
    if (drawerBtn) {
      e.stopPropagation();
      openIuranDrawer(drawerBtn.dataset.studentId);
      return;
    }

    if (e.target.closest('[data-no-row-click="true"]')) return;
    const row = e.target.closest('tr.student-row');
    if (row) openIuranDrawer(row.dataset.studentId);
  });
}

function openIuranDrawer(studentId) {
  state.drawerStudentId = studentId;
  state.drawerNominalInput = '';
  state.drawerMetode = 'Tunai';
  state.drawerTanggal = todayIsoDate();
  state.drawerKeterangan = '';
  renderIuranDrawerContent();
}

function closeDrawer() {
  state.drawerStudentId = null;
  const drawerRoot = $('drawer-root');
  if (drawerRoot) drawerRoot.innerHTML = '';
}

function renderIuranDrawerContent() {
  const drawerRoot = $('drawer-root');
  if (!drawerRoot || !state.drawerStudentId || !state.adminData) return;

  const student = (state.adminData.students || []).find(
    (s) => s.studentId === state.drawerStudentId
  );
  if (!student) {
    closeDrawer();
    return;
  }

  const cfg = state.adminData.config || DEFAULT_CONFIG_FALLBACK;
  const isBendahara = state.auth.role === 'Bendahara';
  const studentTxs = (state.adminData.iuran || []).filter(
    (tx) => tx.studentId === student.studentId
  );
  const preview = previewIuranAllocation(student, state.drawerNominalInput, cfg);

  const quickButtonsHtml = QUICK_AMOUNTS.map(
    (amt) => `
      <button
        type="button"
        data-quick-add="${amt}"
        class="btn-quick-amt px-2.5 py-1.5 rounded-lg text-xs font-mono-num font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 transition-colors cursor-pointer"
      >
        +${amt / 1000}rb
      </button>
    `
  ).join('');

  const waUrl =
    (student.statusBayar === 'Menunggak' || student.statusBayar === 'Kurang') &&
    student.noWa
      ? buildWhatsAppReminderUrl(student, cfg)
      : '';

  const recentReceipt =
    state.lastReceipt && state.lastReceipt.studentId === student.studentId
      ? state.lastReceipt
      : null;
  const waReceiptUrl =
    recentReceipt && student.noWa
      ? buildWhatsAppReceiptUrl(
          student,
          {
            nominal: recentReceipt.nominal,
            metode: recentReceipt.metode,
            tanggal: recentReceipt.tanggal,
            sisaTunggakan: student.tunggakanNominal
          },
          cfg
        )
      : '';

  drawerRoot.innerHTML = `
    <div id="iuran-drawer-backdrop" class="drawer-backdrop" role="dialog" aria-modal="true">
      <div class="drawer-panel">
        <div class="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="font-mono-num text-xs text-slate-500">${escapeHtml(student.studentId)}</span>
              ${getStatusPillHtml(student.statusBayar)}
            </div>
            <h3 class="text-lg font-bold text-slate-900 truncate mt-1">${escapeHtml(student.namaLengkap)}</h3>
            <p class="font-mono-num text-xs text-slate-500">
              NISN ${escapeHtml(student.nisn || '-')} • WA ${escapeHtml(student.noWa || '-')}
              ${student.mingguMulai > 1 ? ` • Mulai Mg ke-${student.mingguMulai}` : ''}
            </p>
          </div>
          <button id="btn-close-drawer" type="button" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer" aria-label="Tutup panel">
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        </div>

        <div class="flex-1 overflow-y-auto p-6 space-y-6">
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
            <p class="text-xs font-medium text-slate-600">
              Sudah bayar <strong class="font-mono-num text-slate-900">${escapeHtml(String(student.mingguTerbayar))} minggu</strong> (${escapeHtml(formatRupiah(student.totalBayar))}),
              sisa cicilan <strong class="font-mono-num text-slate-900">${escapeHtml(formatRupiah(student.sisaCicilan))}</strong>,
              tunggakan <strong class="font-mono-num ${student.tunggakanNominal > 0 ? 'text-red-700' : 'text-[#0D6E5C]'}">${escapeHtml(formatRupiah(student.tunggakanNominal))}</strong>.
            </p>
            ${
              student.cicilanTerkumpul > 0
                ? `<p class="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                    Saldo cicilan masuk minggu berjalan: <strong class="font-mono-num">${escapeHtml(formatRupiah(student.cicilanTerkumpul))}</strong> dari tarif ${escapeHtml(formatRupiah(cfg.tarif_mingguan || 0))}/minggu.
                  </p>`
                : ''
            }
            ${
              waUrl
                ? `
              <div class="pt-1">
                <a href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0D6E5C] hover:underline">
                  <i data-lucide="message-circle" class="w-3.5 h-3.5"></i>
                  <span>Kirim Pengingat Tunggakan via WhatsApp</span>
                </a>
              </div>
            `
                : ''
            }
          </div>

          ${
            recentReceipt
              ? `
            <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs text-emerald-950">
                <p class="font-semibold">Setoran ${escapeHtml(formatRupiah(recentReceipt.nominal))} tersimpan.</p>
                <p class="text-[11px] text-emerald-800">${student.noWa ? 'Kirim tanda terima langsung ke WhatsApp siswa.' : 'Nomor WA siswa belum diisi.'}</p>
              </div>
              ${
                waReceiptUrl
                  ? `<a href="${escapeHtml(waReceiptUrl)}" target="_blank" rel="noopener noreferrer" class="btn-emerald !py-1.5 !px-3 !text-xs">
                      <i data-lucide="send" class="w-3.5 h-3.5"></i>
                      <span>Kirim Struk WA</span>
                    </a>`
                  : ''
              }
            </div>
          `
              : ''
          }

          ${
            isBendahara
              ? `
            <form id="form-drawer-iuran" class="space-y-4">
              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <label for="drawer-nominal-input" class="text-xs font-semibold text-slate-700">Nominal Pembayaran (Rp)</label>
                  <button id="btn-drawer-reset-amt" type="button" class="text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer">Kosongkan</button>
                </div>

                <input
                  id="drawer-nominal-input"
                  type="number"
                  min="1"
                  step="500"
                  value="${escapeHtml(state.drawerNominalInput)}"
                  placeholder="Contoh: 10000"
                  class="input-field font-mono-num text-base font-semibold"
                />

                <div class="flex flex-wrap items-center gap-1.5 mt-2">
                  ${quickButtonsHtml}
                  ${
                    student.tunggakanNominal > 0
                      ? `
                    <button type="button" id="btn-drawer-pay-exact" class="px-2.5 py-1.5 rounded-lg text-xs font-mono-num font-semibold bg-emerald-50 hover:bg-emerald-100 text-[#0D6E5C] border border-emerald-200 transition-colors cursor-pointer">
                      Lunasi (${escapeHtml(formatRupiah(student.tunggakanNominal))})
                    </button>
                  `
                      : ''
                  }
                </div>
              </div>

              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class="block text-xs font-semibold text-slate-700 mb-1.5">Metode</label>
                  <div class="segmented-control w-full" id="drawer-metode-toggle">
                    <button type="button" data-metode="Tunai" class="segmented-btn flex-1 text-center ${state.drawerMetode === 'Tunai' ? 'active' : ''}">Tunai</button>
                    <button type="button" data-metode="Transfer-QRIS" class="segmented-btn flex-1 text-center ${state.drawerMetode === 'Transfer-QRIS' ? 'active' : ''}">Transfer-QRIS</button>
                  </div>
                </div>
                <div>
                  <label for="drawer-tanggal-input" class="block text-xs font-semibold text-slate-700 mb-1.5">Tanggal</label>
                  <input id="drawer-tanggal-input" type="date" value="${escapeHtml(state.drawerTanggal)}" class="input-field font-mono-num text-xs" />
                </div>
              </div>

              <div>
                <label for="drawer-keterangan-input" class="block text-xs font-semibold text-slate-700 mb-1.5">Keterangan (Opsional)</label>
                <input id="drawer-keterangan-input" type="text" value="${escapeHtml(state.drawerKeterangan)}" placeholder="Misal: Cicilan minggu ke-6 atau pelunasan" class="input-field text-xs" />
              </div>

              <div id="drawer-allocation-preview" class="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                ${renderAllocationPreviewInner(preview, student)}
              </div>

              <button id="btn-drawer-submit" type="submit" class="btn-emerald w-full py-2.5">
                <i data-lucide="check" class="w-4 h-4"></i>
                <span>Simpan Setoran Iuran</span>
              </button>
            </form>
          `
              : `
            <div class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              Mode baca (${escapeHtml(state.auth.role)}). Pencatatan setoran iuran dilakukan oleh Bendahara.
            </div>
          `
          }

          <div class="pt-4 border-t border-slate-200">
            <h4 class="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Riwayat Setoran (${studentTxs.length})
            </h4>
            <div class="divide-y divide-slate-100">
              ${
                studentTxs.length === 0
                  ? `<p class="text-xs text-slate-400 py-4 text-center">Belum ada transaksi setoran.</p>`
                  : studentTxs
                      .map(
                        (tx) => `
                      <div class="py-2.5 flex items-center justify-between gap-3">
                        <div class="min-w-0">
                          <div class="flex items-center gap-2">
                            <span class="font-mono-num text-xs font-semibold text-[#0D6E5C]">+${escapeHtml(formatRupiah(tx.nominalBayar))}</span>
                            ${getMethodPillHtml(tx.metode)}
                          </div>
                          <p class="text-xs text-slate-700 truncate mt-0.5">${escapeHtml(tx.keterangan || 'Setoran Iuran Kas')}</p>
                          <p class="font-mono-num text-[11px] text-slate-400 mt-0.5">
                            ${escapeHtml(tx.trxId)} • ${escapeHtml(formatTanggalIndo(tx.tanggal))}
                          </p>
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                          ${
                            student.noWa
                              ? `
                            <a href="${escapeHtml(
                              buildWhatsAppReceiptUrl(
                                student,
                                {
                                  nominal: tx.nominalBayar,
                                  metode: tx.metode,
                                  tanggal: tx.tanggal,
                                  sisaTunggakan: student.tunggakanNominal
                                },
                                cfg
                              )
                            )}" target="_blank" rel="noopener noreferrer" class="p-1.5 rounded-lg text-[#0D6E5C] hover:bg-emerald-50" title="Kirim Struk WA">
                              <i data-lucide="message-circle" class="w-3.5 h-3.5"></i>
                            </a>
                          `
                              : ''
                          }
                          ${
                            isBendahara
                              ? `
                            <button type="button" class="btn-edit-trx p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 cursor-pointer" data-trx-id="${escapeHtml(tx.trxId)}" title="Edit Transaksi">
                              <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                            </button>
                            <button type="button" class="btn-delete-trx p-1.5 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer" data-trx-id="${escapeHtml(tx.trxId)}" title="Hapus Transaksi">
                              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                            </button>
                          `
                              : ''
                          }
                        </div>
                      </div>
                    `
                      )
                      .join('')
              }
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  refreshIcons();

  $('btn-close-drawer')?.addEventListener('click', closeDrawer);
  $('iuran-drawer-backdrop')?.addEventListener('click', (e) => {
    if (e.target === $('iuran-drawer-backdrop')) closeDrawer();
  });

  const updatePreviewOnly = () => {
    const box = $('drawer-allocation-preview');
    if (!box) return;
    box.innerHTML = renderAllocationPreviewInner(
      previewIuranAllocation(student, state.drawerNominalInput, cfg),
      student
    );
    refreshIcons();
  };

  $('drawer-nominal-input')?.addEventListener('input', (e) => {
    state.drawerNominalInput = e.target.value;
    updatePreviewOnly();
  });

  document.querySelectorAll('.btn-quick-amt').forEach((btn) => {
    btn.addEventListener('click', () => {
      const addVal = Number(btn.dataset.quickAdd) || 0;
      const current = Math.max(0, Number(state.drawerNominalInput) || 0);
      state.drawerNominalInput = String(current + addVal);
      const input = $('drawer-nominal-input');
      if (input) input.value = state.drawerNominalInput;
      updatePreviewOnly();
    });
  });

  $('btn-drawer-pay-exact')?.addEventListener('click', () => {
    state.drawerNominalInput = String(student.tunggakanNominal);
    const input = $('drawer-nominal-input');
    if (input) input.value = state.drawerNominalInput;
    updatePreviewOnly();
  });

  $('btn-drawer-reset-amt')?.addEventListener('click', () => {
    state.drawerNominalInput = '';
    const input = $('drawer-nominal-input');
    if (input) {
      input.value = '';
      input.focus();
    }
    updatePreviewOnly();
  });

  $('drawer-metode-toggle')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-metode]');
    if (!btn) return;
    state.drawerMetode = btn.dataset.metode;
    document.querySelectorAll('#drawer-metode-toggle .segmented-btn').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
  });

  $('drawer-tanggal-input')?.addEventListener('change', (e) => {
    state.drawerTanggal = e.target.value || todayIsoDate();
  });

  $('drawer-keterangan-input')?.addEventListener('input', (e) => {
    state.drawerKeterangan = e.target.value;
  });

  $('form-drawer-iuran')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nominal = Math.round(Number(state.drawerNominalInput) || 0);
    if (nominal <= 0) {
      showToast('Masukkan nominal setoran lebih dari Rp 0.', 'error');
      return;
    }

    const btn = $('btn-drawer-submit');
    btn.disabled = true;
    btn.innerHTML = '<span>Menyimpan...</span>';

    try {
      const payload = {
        studentId: student.studentId,
        nominalBayar: nominal,
        metode: state.drawerMetode,
        tanggal: state.drawerTanggal || todayIsoDate(),
        keterangan: state.drawerKeterangan.trim()
      };
      const res = await api.createIuran(state.auth.pin, payload);
      state.drawerNominalInput = '';
      state.drawerKeterangan = '';
      if (res && res.offlineQueued) {
        updateOfflineBadge();
        showToast(
          `Setoran ${formatRupiah(nominal)} disimpan offline di perangkat dan akan dikirim saat online.`,
          'info'
        );
        closeDrawer();
        return;
      }
      state.lastReceipt = {
        studentId: student.studentId,
        nominal,
        metode: payload.metode,
        tanggal: payload.tanggal
      };
      await applyAdminMutationResult(
        res,
        `Setoran ${formatRupiah(nominal)} untuk ${student.namaLengkap} berhasil disimpan.`
      );
    } catch (err) {
      showToast(err.message || 'Gagal menyimpan setoran iuran.', 'error');
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="check" class="w-4 h-4"></i><span>Simpan Setoran Iuran</span>';
      refreshIcons();
    }
  });

  document.querySelectorAll('.btn-edit-trx').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tx = studentTxs.find((t) => t.trxId === btn.dataset.trxId);
      if (tx) openEditIuranModal(tx, student);
    });
  });

  document.querySelectorAll('.btn-delete-trx').forEach((btn) => {
    btn.addEventListener('click', () => {
      const trxId = btn.dataset.trxId;
      openReasonConfirmModal({
        title: 'Hapus Transaksi Iuran',
        message: `Transaksi ${trxId} akan dihapus dan dicatat ke Audit Log beserta alasan penghapusan.`,
        confirmLabel: 'Hapus Transaksi',
        onConfirm: async (alasan) => {
          const res = await api.deleteIuran(state.auth.pin, { trxId, alasan });
          await applyAdminMutationResult(res, `Transaksi ${trxId} berhasil dihapus.`);
        }
      });
    });
  });
}

function renderAllocationPreviewInner(preview, student) {
  return `
    <div class="flex items-center justify-between gap-2">
      <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
        Pratinjau Hasil Alokasi
      </span>
      ${getStatusPillHtml(preview.statusBayarAfter)}
    </div>
    <p class="text-xs text-slate-700 leading-relaxed">
      ${escapeHtml(preview.allocationSummaryText)}
    </p>
    <div class="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-[11px]">
      <div>
        <span class="text-slate-400">Minggu Terbayar</span>
        <p class="font-mono-num font-semibold text-slate-900 mt-0.5">${student.mingguTerbayar} → ${preview.mingguAfter} mg</p>
      </div>
      <div>
        <span class="text-slate-400">Sisa Cicilan</span>
        <p class="font-mono-num font-semibold text-slate-900 mt-0.5">${escapeHtml(formatRupiah(preview.sisaCicilanAfter))}</p>
      </div>
      <div>
        <span class="text-slate-400">Tunggakan Akhir</span>
        <p class="font-mono-num font-semibold ${preview.tunggakanNominalAfter > 0 ? 'text-red-700' : 'text-[#0D6E5C]'} mt-0.5">
          ${escapeHtml(formatRupiah(preview.tunggakanNominalAfter))}
        </p>
      </div>
    </div>
  `;
}

/* ============================================================================
 * TAB 3: BUKU KAS UMUM & NOTA (DENGAN KUNCI AUDIT & CATATAN PENOLAKAN)
 * ============================================================================ */

function renderAdminKasTab(root, data) {
  const isBendahara = state.auth.role === 'Bendahara';
  const summary = data.summary || {};
  const rows = (data.kas || []).filter((k) => {
    if (state.kasFilterJenis !== 'ALL' && k.jenis !== state.kasFilterJenis) return false;
    if (state.kasFilterAudit !== 'ALL' && k.statusAudit !== state.kasFilterAudit) return false;
    if (state.kasSearch) {
      const q = state.kasSearch.toLowerCase();
      const hay = `${k.kasId} ${k.uraian} ${k.kategori} ${k.catatanAudit || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  root.innerHTML = `
    <div class="space-y-4">
      <!-- Ringkasan Arus Buku Kas Umum (3 Panel Fungsional) -->
      <div class="grid grid-cols-1 md:grid-cols-12 gap-4">
        <div class="md:col-span-5 surface-card p-4 flex items-center justify-between gap-3">
          <div>
            <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Total Pengeluaran Kas</p>
            <p class="font-mono-num text-xl font-bold text-rose-700 mt-1">
              ${escapeHtml(formatRupiah(summary.totalPengeluaran || 0))}
            </p>
            <p class="font-mono-num text-[11px] text-slate-500 mt-0.5">
              Tunai ${escapeHtml(formatRupiah(summary.pengeluaranTunai || 0))} • QRIS ${escapeHtml(formatRupiah(summary.pengeluaranNonTunai || 0))}
            </p>
          </div>
          ${
            isBendahara
              ? `
            <button id="btn-hero-kas-keluar" type="button" class="btn-expense shrink-0">
              <i data-lucide="minus-circle" class="w-4 h-4"></i>
              <span>Input Pengeluaran</span>
            </button>
          `
              : ''
          }
        </div>

        <div class="md:col-span-3 surface-card p-4 flex flex-col justify-center">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Pemasukan Lain</p>
          <p class="font-mono-num text-lg font-bold text-[#0D6E5C] mt-1">
            +${escapeHtml(formatRupiah(summary.totalPemasukanLain || 0))}
          </p>
          <p class="text-[11px] text-slate-500 mt-0.5">Di luar iuran mingguan siswa</p>
        </div>

        <div class="md:col-span-4 surface-card p-4 flex flex-col justify-center">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Status Verifikasi &amp; Rencana</p>
          <div class="flex flex-wrap items-center gap-1.5 mt-2">
            <span class="status-pill badge-disetujui font-mono-num">Disetujui: ${summary.approvedAuditCount || 0}</span>
            <span class="status-pill badge-pending font-mono-num">Pending: ${summary.pendingAuditCount || 0}</span>
            <span class="status-pill badge-nontunai font-mono-num">Rencana: ${summary.rencanaCount || 0}</span>
            <span class="status-pill badge-ditolak font-mono-num">Ditolak: ${summary.rejectedAuditCount || 0}</span>
          </div>
        </div>
      </div>

      <div class="surface-card overflow-hidden">
        <div class="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 class="text-base font-bold text-slate-900">Buku Kas Umum, Rencana Belanja, &amp; Mutasi Dompet</h2>
            <p class="text-xs text-slate-500 mt-0.5">
              Catat pengeluaran riil, ajukan rencana belanja/kasbon sebelum membeli, atau catat mutasi tarik/setor tunai antar-dompet.
            </p>
          </div>

          ${
            isBendahara
              ? `
            <div class="flex flex-wrap items-center gap-2">
              <button id="btn-add-kas-mutasi" type="button" class="btn-secondary !text-xs">
                <i data-lucide="arrow-left-right" class="w-3.5 h-3.5 text-sky-700"></i>
                <span>Mutasi Dompet</span>
              </button>
              <button id="btn-add-kas-masuk" type="button" class="btn-secondary !text-xs">
                <i data-lucide="arrow-down-left" class="w-3.5 h-3.5 text-[#0D6E5C]"></i>
                <span>Pemasukan Lain</span>
              </button>
              <button id="btn-add-kas-keluar" type="button" class="btn-expense !text-xs">
                <i data-lucide="plus" class="w-3.5 h-3.5"></i>
                <span>Input Pengeluaran</span>
              </button>
            </div>
          `
              : ''
          }
        </div>

      <div class="p-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2 flex-1">
          <div class="relative flex-1 min-w-[200px] max-w-sm">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"></i>
            <input
              id="admin-kas-search"
              type="text"
              value="${escapeHtml(state.kasSearch)}"
              placeholder="Cari uraian, kategori, atau ID KAS..."
              class="input-field !pl-9 !py-2"
            />
          </div>

          <select id="admin-kas-audit-select" class="input-field !w-auto !py-2 text-xs font-medium">
            <option value="ALL" ${state.kasFilterAudit === 'ALL' ? 'selected' : ''}>Semua Status</option>
            <option value="Pending" ${state.kasFilterAudit === 'Pending' ? 'selected' : ''}>Pending Audit</option>
            <option value="Disetujui" ${state.kasFilterAudit === 'Disetujui' ? 'selected' : ''}>Disetujui</option>
            <option value="Rencana" ${state.kasFilterAudit === 'Rencana' ? 'selected' : ''}>Rencana (Menunggu Izin)</option>
            <option value="Rencana Disetujui" ${state.kasFilterAudit === 'Rencana Disetujui' ? 'selected' : ''}>Rencana Diizinkan</option>
            <option value="Ditolak" ${state.kasFilterAudit === 'Ditolak' ? 'selected' : ''}>Ditolak</option>
          </select>
        </div>

        <div class="segmented-control flex-wrap" id="admin-kas-jenis-filter">
          <button type="button" data-jenis="ALL" class="segmented-btn ${state.kasFilterJenis === 'ALL' ? 'active' : ''}">Semua</button>
          <button type="button" data-jenis="Pengeluaran" class="segmented-btn ${state.kasFilterJenis === 'Pengeluaran' ? 'active' : ''}">Pengeluaran</button>
          <button type="button" data-jenis="Pemasukan Lain" class="segmented-btn ${state.kasFilterJenis === 'Pemasukan Lain' ? 'active' : ''}">Pemasukan Lain</button>
          <button type="button" data-jenis="Mutasi Kas" class="segmented-btn ${state.kasFilterJenis === 'Mutasi Kas' ? 'active' : ''}">Mutasi</button>
        </div>
      </div>

      <div class="overflow-x-auto">
        <table class="ledger-table table-cards">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Uraian &amp; Catatan Audit</th>
              <th>Metode</th>
              <th>Status Audit</th>
              <th>Nota</th>
              <th class="text-right">Nominal</th>
              ${isBendahara ? '<th class="text-right">Aksi</th>' : ''}
            </tr>
          </thead>
          <tbody id="admin-kas-tbody">
            ${
              rows.length === 0
                ? `
              <tr>
                <td colspan="${isBendahara ? 7 : 6}" class="text-center text-sm text-slate-400 py-10">
                  Tidak ada transaksi buku kas yang sesuai dengan filter.
                </td>
              </tr>
            `
                : rows
                    .map((row) => {
                      const isOut = row.jenis === 'Pengeluaran';
                      const isMutasi = row.jenis === 'Mutasi Kas';
                      const isLocked = isOut && row.statusAudit === 'Disetujui';
                      const isRejected = isOut && row.statusAudit === 'Ditolak';
                      const isRencanaApproved = isOut && row.statusAudit === 'Rencana Disetujui';
                      const safeUrl = sanitizeSafeUrl(row.linkFotoNota);
                      const notaCell = safeUrl
                        ? `<button type="button" class="btn-kas-preview-nota inline-flex items-center gap-1 text-xs font-medium text-[#0D6E5C] hover:underline cursor-pointer" data-nota-url="${escapeHtml(safeUrl)}" data-nota-title="${escapeHtml(row.uraian)}" data-nota-meta="${escapeHtml(formatTanggalIndo(row.tanggal))} • ${escapeHtml(formatRupiah(row.nominal))}"><i data-lucide="image" class="w-3.5 h-3.5"></i><span>Lihat Nota</span></button>`
                        : `<span class="text-[11px] text-slate-400">Tanpa Foto</span>`;
                      const amountCls = isRejected
                        ? 'text-slate-400 line-through'
                        : isMutasi
                          ? 'text-sky-700'
                          : isOut
                            ? 'text-red-700'
                            : 'text-[#0D6E5C]';
                      const sign = isMutasi ? '' : isOut ? '-' : '+';

                      const auditNoteHtml =
                        row.catatanAudit && row.catatanAudit !== '-'
                          ? `<div class="mt-1 text-[11px] px-2 py-1 rounded-md border ${
                              isRejected
                                ? 'bg-red-50 border-red-200 text-red-800 font-medium'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                            }">${isRejected ? 'Alasan Ditolak: ' : 'Catatan Audit: '}${escapeHtml(row.catatanAudit)}</div>`
                          : '';

                      let actionCell = '';
                      if (isBendahara) {
                        if (isLocked) {
                          actionCell = `
                            <td data-label="Aksi" class="text-right whitespace-nowrap">
                              <span class="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400" title="Terkunci karena sudah Disetujui Wali Kelas">
                                <i data-lucide="lock" class="w-3.5 h-3.5"></i>
                                <span>Terkunci</span>
                              </span>
                            </td>
                          `;
                        } else {
                          actionCell = `
                            <td data-label="" class="text-right whitespace-nowrap">
                              <div class="inline-flex items-center gap-1.5">
                                ${
                                  isRencanaApproved
                                    ? `<button type="button" class="btn-realize-kas btn-emerald !py-1 !px-2.5 !text-xs" data-kas-id="${escapeHtml(row.kasId)}">Realisasikan</button>`
                                    : ''
                                }
                                <button type="button" class="btn-edit-kas ${isRejected ? 'btn-secondary !py-1 !px-2 !text-xs' : 'p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer'}" data-kas-id="${escapeHtml(row.kasId)}" title="${isRejected ? 'Perbaiki &amp; Ajukan Ulang' : 'Edit Transaksi'}">
                                  <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                                  ${isRejected ? '<span>Perbaiki</span>' : ''}
                                </button>
                                <button type="button" class="btn-delete-kas p-1.5 rounded-lg border border-slate-200 text-red-600 hover:bg-red-50 cursor-pointer" data-kas-id="${escapeHtml(row.kasId)}" title="Hapus Transaksi">
                                  <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                                </button>
                              </div>
                            </td>
                          `;
                        }
                      }

                      return `
                        <tr>
                          <td data-label="Tanggal">
                            <div>
                              <div class="font-mono-num text-xs text-slate-700">${escapeHtml(formatTanggalIndo(row.tanggal))}</div>
                              <div class="font-mono-num text-[11px] text-slate-400">${escapeHtml(row.kasId)}</div>
                            </div>
                          </td>
                          <td data-label="">
                            <div class="text-left">
                              <div class="font-medium text-slate-900">${escapeHtml(row.uraian)}</div>
                              <div class="text-xs text-slate-500 mt-0.5">${escapeHtml(row.kategori)} • ${escapeHtml(row.jenis)}</div>
                              ${auditNoteHtml}
                            </div>
                          </td>
                          <td data-label="Metode">${getMethodPillHtml(row.metode)}</td>
                          <td data-label="Audit">${getStatusPillHtml(row.statusAudit)}</td>
                          <td data-label="Nota">${notaCell}</td>
                          <td data-label="Nominal" class="font-mono-num text-right font-semibold whitespace-nowrap ${amountCls}">
                            ${sign}${escapeHtml(formatRupiah(row.nominal))}
                          </td>
                          ${actionCell}
                        </tr>
                      `;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
      </div>
    </div>
  `;

  $('btn-hero-kas-keluar')?.addEventListener('click', () => openKasFormModal('Pengeluaran', null));
  $('btn-add-kas-keluar')?.addEventListener('click', () => openKasFormModal('Pengeluaran', null));
  $('btn-add-kas-masuk')?.addEventListener('click', () => openKasFormModal('Pemasukan Lain', null));
  $('btn-add-kas-mutasi')?.addEventListener('click', () => openKasFormModal('Mutasi Kas', null));

  $('admin-kas-search')?.addEventListener('input', (e) => {
    state.kasSearch = String(e.target.value || '').trim();
    const pos = e.target.selectionStart;
    renderAdminKasTab(root, data);
    refreshIcons();
    const input = $('admin-kas-search');
    if (input) {
      input.focus();
      input.setSelectionRange(pos, pos);
    }
  });

  $('admin-kas-audit-select')?.addEventListener('change', (e) => {
    state.kasFilterAudit = e.target.value;
    renderAdminKasTab(root, data);
    refreshIcons();
  });

  $('admin-kas-jenis-filter')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-jenis]');
    if (!btn) return;
    state.kasFilterJenis = btn.dataset.jenis;
    renderAdminKasTab(root, data);
    refreshIcons();
  });

  $('admin-kas-tbody')?.addEventListener('click', (e) => {
    const notaBtn = e.target.closest('.btn-kas-preview-nota');
    if (notaBtn) {
      openReceiptModal(
        notaBtn.dataset.notaUrl,
        notaBtn.dataset.notaTitle,
        notaBtn.dataset.notaMeta
      );
      return;
    }

    const realizeBtn = e.target.closest('.btn-realize-kas');
    if (realizeBtn) {
      const kas = (data.kas || []).find((k) => k.kasId === realizeBtn.dataset.kasId);
      if (kas) openKasFormModal('Pengeluaran', kas, { realisasikanRencana: true });
      return;
    }

    const editBtn = e.target.closest('.btn-edit-kas');
    if (editBtn) {
      const kas = (data.kas || []).find((k) => k.kasId === editBtn.dataset.kasId);
      if (kas) openKasFormModal(kas.jenis, kas);
      return;
    }

    const delBtn = e.target.closest('.btn-delete-kas');
    if (delBtn) {
      const kasId = delBtn.dataset.kasId;
      openReasonConfirmModal({
        title: 'Hapus Transaksi Buku Kas',
        message: `Transaksi ${kasId} akan dihapus dan tercatat ke Audit Log beserta alasan penghapusan.`,
        confirmLabel: 'Hapus Kas',
        onConfirm: async (alasan) => {
          const res = await api.deleteKas(state.auth.pin, { kasId, alasan });
          await applyAdminMutationResult(res, `Transaksi ${kasId} berhasil dihapus.`);
        }
      });
    }
  });
}

/* ============================================================================
 * TAB 4: PANEL AUDIT WALI KELAS (DENGAN REOPEN & AUDIT LOG)
 * ============================================================================ */

function renderAdminAuditTab(root, data) {
  const isWaliKelas = state.auth.role === 'Wali Kelas';
  const allKas = data.kas || [];
  const pendingRows = allKas.filter(
    (k) => k.jenis === 'Pengeluaran' && (k.statusAudit === 'Pending' || k.statusAudit === 'Rencana')
  );
  const historyRows = allKas.filter(
    (k) => k.jenis === 'Pengeluaran' && k.statusAudit !== 'Pending' && k.statusAudit !== 'Rencana'
  );
  const auditLogs = data.auditLogs || [];

  let bodyHtml = '';

  if (state.auditSubTab === 'pending') {
    bodyHtml =
      pendingRows.length === 0
        ? `
        <div class="p-10 text-center space-y-2">
          <p class="text-sm font-semibold text-slate-800">Tidak Ada Pengeluaran Menunggu Audit</p>
          <p class="text-xs text-slate-500">Seluruh transaksi pengeluaran kelas telah diverifikasi.</p>
        </div>
      `
        : `
        <div class="divide-y divide-slate-200">
          ${pendingRows
            .map((row) => {
              const safeUrl = sanitizeSafeUrl(row.linkFotoNota);
              return `
                <div class="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/60">
                  <div class="space-y-1.5">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-mono-num text-xs font-semibold text-slate-500">${escapeHtml(row.kasId)}</span>
                      ${getStatusPillHtml(row.statusAudit)}
                      ${getMethodPillHtml(row.metode)}
                      <span class="font-mono-num text-xs text-slate-500">${escapeHtml(formatTanggalIndo(row.tanggal))}</span>
                    </div>
                    <h3 class="text-base font-bold text-slate-900">${escapeHtml(row.uraian)}</h3>
                    <p class="text-xs text-slate-500">
                      Kategori: <strong class="text-slate-700">${escapeHtml(row.kategori)}</strong> • Dicatat oleh ${escapeHtml(row.dicatatOleh)}
                    </p>
                    ${row.catatanAudit ? `<p class="text-xs text-amber-800">${escapeHtml(row.catatanAudit)}</p>` : ''}
                  </div>

                  <div class="flex flex-wrap items-center gap-3 shrink-0">
                    <span class="font-mono-num text-lg font-bold text-red-700">${escapeHtml(formatRupiah(row.nominal))}</span>
                    <button type="button" class="btn-audit-review ${safeUrl ? 'btn-primary' : 'btn-secondary'} !text-xs" data-kas-id="${escapeHtml(row.kasId)}">
                      <i data-lucide="file-search" class="w-3.5 h-3.5"></i>
                      <span>${isWaliKelas ? 'Tinjau Nota &amp; Audit' : 'Lihat Detail'}</span>
                    </button>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
  } else if (state.auditSubTab === 'history') {
    bodyHtml = `
      <div class="overflow-x-auto">
        <table class="ledger-table table-cards">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Uraian &amp; Catatan Audit</th>
              <th>Metode</th>
              <th>Status</th>
              <th>Nota</th>
              <th class="text-right">Nominal</th>
              ${isWaliKelas ? '<th class="text-right">Kontrol</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${
              historyRows.length === 0
                ? `<tr><td colspan="${isWaliKelas ? 7 : 6}" class="text-center text-sm text-slate-400 py-8">Belum ada riwayat verifikasi audit.</td></tr>`
                : historyRows
                    .map((row) => {
                      const safeUrl = sanitizeSafeUrl(row.linkFotoNota);
                      return `
                        <tr>
                          <td data-label="Tanggal" class="font-mono-num text-xs text-slate-600">${escapeHtml(formatTanggalIndo(row.tanggal))}</td>
                          <td data-label="">
                            <div class="text-left">
                              <div class="font-medium text-slate-900">${escapeHtml(row.uraian)}</div>
                              <div class="text-xs text-slate-500">${escapeHtml(row.kategori)} • ${escapeHtml(row.kasId)}</div>
                              ${row.catatanAudit ? `<div class="text-[11px] text-slate-600 mt-0.5">Catatan: ${escapeHtml(row.catatanAudit)}</div>` : ''}
                            </div>
                          </td>
                          <td data-label="Metode">${getMethodPillHtml(row.metode)}</td>
                          <td data-label="Status">${getStatusPillHtml(row.statusAudit)}</td>
                          <td data-label="Nota">
                            ${
                              safeUrl
                                ? `<button type="button" class="btn-audit-preview-nota text-xs font-medium text-[#0D6E5C] hover:underline cursor-pointer" data-nota-url="${escapeHtml(safeUrl)}" data-nota-title="${escapeHtml(row.uraian)}" data-nota-meta="${escapeHtml(formatTanggalIndo(row.tanggal))} • ${escapeHtml(formatRupiah(row.nominal))}">Lihat Nota</button>`
                                : '<span class="text-xs text-slate-400">-</span>'
                            }
                          </td>
                          <td data-label="Nominal" class="font-mono-num text-right font-semibold text-slate-900">${escapeHtml(formatRupiah(row.nominal))}</td>
                          ${
                            isWaliKelas
                              ? `
                            <td data-label="Kontrol" class="text-right whitespace-nowrap">
                              ${
                                row.statusAudit === 'Disetujui'
                                  ? `<button type="button" class="btn-reopen-kas btn-secondary !py-1 !px-2 !text-xs" data-kas-id="${escapeHtml(row.kasId)}" title="Buka kunci agar Bendahara bisa memperbaiki">Buka Kunci</button>`
                                  : '<span class="text-xs text-slate-400">-</span>'
                              }
                            </td>
                          `
                              : ''
                          }
                        </tr>
                      `;
                    })
                    .join('')
            }
          </tbody>
        </table>
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="overflow-x-auto">
        <table class="ledger-table table-cards">
          <thead>
            <tr>
              <th>Waktu</th>
              <th>Aktor</th>
              <th>Aksi</th>
              <th>Tabel</th>
              <th>Alasan / Catatan</th>
            </tr>
          </thead>
          <tbody>
            ${
              auditLogs.length === 0
                ? `<tr><td colspan="5" class="text-center text-sm text-slate-400 py-8">Belum ada catatan di Audit Log.</td></tr>`
                : auditLogs
                    .slice(0, 120)
                    .map(
                      (log) => `
                        <tr>
                          <td class="font-mono-num text-xs text-slate-500 whitespace-nowrap">${escapeHtml(formatTimestampIndo(log.timestamp))}</td>
                          <td class="text-xs font-medium text-slate-800">${escapeHtml(log.aktor)}</td>
                          <td><span class="status-pill badge-netral font-mono-num">${escapeHtml(log.aksi)}</span></td>
                          <td class="font-mono-num text-xs text-slate-600">${escapeHtml(log.targetTabel)}</td>
                          <td class="text-xs text-slate-700">${escapeHtml(log.alasan || '-')}</td>
                        </tr>
                      `
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
    `;
  }

  root.innerHTML = `
    <div class="space-y-4">
      ${
        !isWaliKelas
          ? `
        <div class="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-600 flex items-center gap-2">
          <i data-lucide="info" class="w-4 h-4 text-slate-500 shrink-0"></i>
          <span>Persetujuan, penolakan, dan pembukaan kunci transaksi pengeluaran hanya dapat dilakukan oleh akun <strong>Wali Kelas (Auditor)</strong>.</span>
        </div>
      `
          : ''
      }

      <div class="surface-card overflow-hidden">
        <div class="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 class="text-base font-bold text-slate-900">Panel Audit Wali Kelas</h2>
            <p class="text-xs text-slate-500 mt-0.5">Verifikasi bukti nota pengeluaran sebelum dikunci ke dalam LPJ resmi.</p>
          </div>
          <div class="segmented-control" id="audit-subtabs">
            <button type="button" data-subtab="pending" class="segmented-btn ${state.auditSubTab === 'pending' ? 'active' : ''}">Antrean Pending (${pendingRows.length})</button>
            <button type="button" data-subtab="history" class="segmented-btn ${state.auditSubTab === 'history' ? 'active' : ''}">Riwayat Verifikasi (${historyRows.length})</button>
            <button type="button" data-subtab="logs" class="segmented-btn ${state.auditSubTab === 'logs' ? 'active' : ''}">Audit Log (${auditLogs.length})</button>
          </div>
        </div>

        ${bodyHtml}
      </div>
    </div>
  `;

  $('audit-subtabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-subtab]');
    if (!btn) return;
    state.auditSubTab = btn.dataset.subtab;
    renderAdminAuditTab(root, data);
    refreshIcons();
  });

  document.querySelectorAll('.btn-audit-review').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kas = allKas.find((k) => k.kasId === btn.dataset.kasId);
      if (kas) openAuditReviewModal(kas);
    });
  });

  document.querySelectorAll('.btn-audit-preview-nota').forEach((btn) => {
    btn.addEventListener('click', () => {
      openReceiptModal(
        btn.dataset.notaUrl,
        btn.dataset.notaTitle,
        btn.dataset.notaMeta
      );
    });
  });

  document.querySelectorAll('.btn-reopen-kas').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kasId = btn.dataset.kasId;
      openReasonConfirmModal({
        title: 'Buka Kunci Transaksi Disetujui',
        message: `Status ${kasId} akan dikembalikan menjadi Pending agar Bendahara dapat memperbaiki atau menghapus transaksi.`,
        confirmLabel: 'Buka Kunci (Pending)',
        confirmClass: 'btn-primary',
        onConfirm: async (alasan) => {
          const res = await api.reopenKas(state.auth.pin, { kasId, alasan });
          await applyAdminMutationResult(res, `Kunci transaksi ${kasId} dibuka kembali (Pending).`);
        }
      });
    });
  });
}

/* ============================================================================
 * TAB 5: LAPORAN, CASH OPNAME, EXPORT EXCEL (.XLSX), & CETAK LPJ A4
 * ============================================================================ */

function renderAdminLaporanTab(root, data) {
  const cfg = data.config || DEFAULT_CONFIG_FALLBACK;
  const summary = data.summary || {};
  const opname = calculateCashOpname(summary);
  const kasValid = (data.kas || []).filter(
    (k) =>
      k.statusAudit !== 'Ditolak' &&
      k.statusAudit !== 'Rencana' &&
      k.statusAudit !== 'Rencana Disetujui'
  );
  const allExpenses = kasValid.filter((k) => k.jenis === 'Pengeluaran');
  const availableMonths = Array.from(
    new Set(allExpenses.map((e) => String(e.tanggal || '').slice(0, 7)).filter(Boolean))
  ).sort((a, b) => b.localeCompare(a));

  if (state.lpjMonth !== 'ALL' && !availableMonths.includes(state.lpjMonth)) {
    state.lpjMonth = 'ALL';
  }
  const printExpenses =
    state.lpjMonth === 'ALL'
      ? allExpenses
      : allExpenses.filter((e) => String(e.tanggal || '').startsWith(state.lpjMonth));
  const totalPrintedExpense = printExpenses.reduce(
    (acc, e) => acc + (Number(e.nominal) || 0),
    0
  );
  const todayFormatted = formatTanggalIndo(todayIsoDate(), false);

  let opnameHistory = [];
  try {
    opnameHistory = JSON.parse(cfg.riwayat_opname_json || '[]');
    if (!Array.isArray(opnameHistory)) opnameHistory = [];
  } catch (err) {
    opnameHistory = [];
  }

  const physicalVal =
    state.physicalCashInput !== '' ? Number(state.physicalCashInput) : null;
  const diffPhysical =
    physicalVal !== null && !Number.isNaN(physicalVal)
      ? physicalVal - opname.saldoTunai
      : null;

  const opnameDiffHtml =
    diffPhysical === null
      ? `<span class="text-xs text-slate-400">Masukkan nominal hasil hitung fisik uang tunai untuk membandingkan.</span>`
      : diffPhysical === 0
        ? `<span class="status-pill badge-lunas font-mono-num">Sesuai (Selisih Rp 0)</span>`
        : `<span class="status-pill ${diffPhysical > 0 ? 'badge-kurang' : 'badge-menunggak'} font-mono-num">Selisih ${diffPhysical > 0 ? '+' : ''}${escapeHtml(formatRupiah(diffPhysical))}</span>`;

  const netMutasiTunai = opname.mutasiKeTunai - opname.mutasiKeNonTunai;
  const netMutasiNonTunai = opname.mutasiKeNonTunai - opname.mutasiKeTunai;

  root.innerHTML = `
    <div class="space-y-6">
      <div class="no-print surface-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 class="text-base font-bold text-slate-900">Laporan Pertanggungjawaban &amp; Cash Opname</h2>
          <p class="text-xs text-slate-500 mt-0.5">
            Rekonsiliasi saldo Tunai vs QRIS, simpan berita acara Cash Opname, export Excel multi-sheet, dan cetak LPJ lengkap A4.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5">
          <select id="lpj-month-filter" class="input-field !w-auto !py-2 text-xs font-medium">
            <option value="ALL" ${state.lpjMonth === 'ALL' ? 'selected' : ''}>Semua Periode (${allExpenses.length} Transaksi)</option>
            ${availableMonths
              .map(
                (ym) =>
                  `<option value="${escapeHtml(ym)}" ${state.lpjMonth === ym ? 'selected' : ''}>Bulan ${escapeHtml(getMonthLabelIndo(ym))}</option>`
              )
              .join('')}
          </select>
          <button id="btn-export-xlsx" type="button" class="btn-emerald">
            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
            <span>Export Excel (.xlsx)</span>
          </button>
          <button id="btn-print-lpj" type="button" class="btn-primary">
            <i data-lucide="printer" class="w-4 h-4"></i>
            <span>Cetak LPJ Lengkap (A4)</span>
          </button>
        </div>
      </div>

      <div class="no-print surface-card overflow-hidden">
        <div class="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 class="text-sm font-bold text-slate-900">Rekonsiliasi &amp; Simpan Berita Acara Cash Opname</h3>
            <p class="text-xs text-slate-500">Hitung uang fisik di laci lalu simpan sebagai arsip pemeriksaan berkala.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <input
              id="input-opname-fisik"
              type="number"
              min="0"
              value="${escapeHtml(state.physicalCashInput)}"
              placeholder="Hitung Fisik: ${escapeHtml(String(opname.saldoTunai))}"
              class="input-field !w-44 !py-1.5 font-mono-num text-xs"
            />
            <input
              id="input-opname-note"
              type="text"
              value="${escapeHtml(state.opnameNote)}"
              placeholder="Catatan (opsional)"
              class="input-field !w-44 !py-1.5 text-xs"
            />
            <button id="btn-save-opname" type="button" class="btn-emerald !py-1.5 !px-3 !text-xs">
              <i data-lucide="bookmark-check" class="w-3.5 h-3.5"></i>
              <span>Simpan Berita Acara</span>
            </button>
          </div>
        </div>

        <div class="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <span class="text-xs text-slate-600">Status Cocok Fisik Tunai:</span>
          <div id="opname-diff-result">${opnameDiffHtml}</div>
        </div>

        <div class="overflow-x-auto">
          <table class="ledger-table">
            <thead>
              <tr>
                <th>Komponen Arus Kas</th>
                <th class="text-right">Tunai (Cash Box)</th>
                <th class="text-right">Transfer / QRIS</th>
                <th class="text-right">Total Keseluruhan</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="font-medium text-slate-700">Saldo Awal Periode</td>
                <td class="font-mono-num text-right">${escapeHtml(formatRupiah(opname.saldoAwalTunai))}</td>
                <td class="font-mono-num text-right">${escapeHtml(formatRupiah(opname.saldoAwalNonTunai))}</td>
                <td class="font-mono-num text-right font-semibold">${escapeHtml(formatRupiah(opname.saldoAwalTunai + opname.saldoAwalNonTunai))}</td>
              </tr>
              <tr>
                <td class="font-medium text-slate-700">Penerimaan Iuran Siswa</td>
                <td class="font-mono-num text-right text-[#0D6E5C]">+${escapeHtml(formatRupiah(opname.iuranTunai))}</td>
                <td class="font-mono-num text-right text-[#0D6E5C]">+${escapeHtml(formatRupiah(opname.iuranNonTunai))}</td>
                <td class="font-mono-num text-right font-semibold text-[#0D6E5C]">+${escapeHtml(formatRupiah(opname.iuranTunai + opname.iuranNonTunai))}</td>
              </tr>
              <tr>
                <td class="font-medium text-slate-700">Pemasukan Lain &amp; Patungan</td>
                <td class="font-mono-num text-right text-[#0D6E5C]">+${escapeHtml(formatRupiah(opname.pemasukanLainTunai))}</td>
                <td class="font-mono-num text-right text-[#0D6E5C]">+${escapeHtml(formatRupiah(opname.pemasukanLainNonTunai))}</td>
                <td class="font-mono-num text-right font-semibold text-[#0D6E5C]">+${escapeHtml(formatRupiah(opname.pemasukanLainTunai + opname.pemasukanLainNonTunai))}</td>
              </tr>
              <tr>
                <td class="font-medium text-slate-700">Pengeluaran Kas</td>
                <td class="font-mono-num text-right text-red-700">-${escapeHtml(formatRupiah(opname.pengeluaranTunai))}</td>
                <td class="font-mono-num text-right text-red-700">-${escapeHtml(formatRupiah(opname.pengeluaranNonTunai))}</td>
                <td class="font-mono-num text-right font-semibold text-red-700">-${escapeHtml(formatRupiah(opname.pengeluaranTunai + opname.pengeluaranNonTunai))}</td>
              </tr>
              <tr>
                <td class="font-medium text-slate-700">Mutasi Antar-Dompet (Tarik/Setor)</td>
                <td class="font-mono-num text-right text-sky-700">${netMutasiTunai >= 0 ? '+' : ''}${escapeHtml(formatRupiah(netMutasiTunai))}</td>
                <td class="font-mono-num text-right text-sky-700">${netMutasiNonTunai >= 0 ? '+' : ''}${escapeHtml(formatRupiah(netMutasiNonTunai))}</td>
                <td class="font-mono-num text-right text-slate-400">Rp 0</td>
              </tr>
              <tr class="bg-slate-50">
                <td class="font-bold text-slate-900">Saldo Akhir Buku</td>
                <td class="font-mono-num text-right font-bold text-slate-900">${escapeHtml(formatRupiah(opname.saldoTunai))}</td>
                <td class="font-mono-num text-right font-bold text-slate-900">${escapeHtml(formatRupiah(opname.saldoNonTunai))}</td>
                <td class="font-mono-num text-right font-bold text-[#0D6E5C]">${escapeHtml(formatRupiah(opname.saldoTotal))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        ${
          opnameHistory.length > 0
            ? `
          <div class="p-4 bg-slate-50 border-t border-slate-200 space-y-2">
            <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500">
              Arsip Berita Acara Cash Opname (${opnameHistory.length})
            </h4>
            <div class="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl px-3">
              ${opnameHistory
                .slice(0, 6)
                .map(
                  (rec) => `
                  <div class="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span class="font-mono-num font-semibold text-slate-800">${escapeHtml(formatTanggalIndo(rec.tanggal))}</span>
                      <span class="text-slate-500"> • ${escapeHtml(rec.pemeriksa || '-')}</span>
                      <p class="text-[11px] text-slate-500">${escapeHtml(rec.catatan || '-')}</p>
                    </div>
                    <div class="text-right font-mono-num">
                      <span class="text-slate-800 font-semibold">Fisik ${escapeHtml(formatRupiah(rec.fisikTunai))}</span>
                      <span class="ml-1.5 status-pill ${rec.selisih === 0 ? 'badge-lunas' : 'badge-menunggak'} !text-[10px]">
                        Selisih ${rec.selisih >= 0 ? '+' : ''}${escapeHtml(formatRupiah(rec.selisih))}
                      </span>
                    </div>
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
        `
            : ''
        }
      </div>

      <!-- DOKUMEN CETAK LPJ LENGKAP A4 (MENDUKUNG MULTI-HALAMAN) -->
      <div id="lpj-print-document" class="lpj-sheet space-y-5">
        <div class="flex items-center justify-between gap-4 pb-3 border-b-2 border-slate-900">
          <div class="flex items-center gap-3">
            <div class="brand-logo-slot !w-12 !h-12">
              <img
                src="assets/logo-sekolah.png"
                alt="Logo Sekolah"
                class="brand-logo-img"
                onerror="this.classList.add('hidden'); this.nextElementSibling.classList.remove('hidden');"
              />
              <span class="brand-monogram hidden" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                  <rect x="3" y="4" width="18" height="3.2" rx="1" fill="#FFFFFF" />
                  <rect x="3" y="10.4" width="12" height="3.2" rx="1" fill="#10B981" />
                  <rect x="3" y="16.8" width="18" height="3.2" rx="1" fill="#FFFFFF" />
                  <rect x="17" y="10.4" width="4" height="3.2" rx="1" fill="#94A3B8" />
                </svg>
              </span>
            </div>
            <div>
              <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                ${escapeHtml(cfg.nama_sekolah || 'Sekolah')}
              </p>
              <h3 class="text-base font-bold uppercase tracking-tight text-slate-900">
                Laporan Pertanggungjawaban (LPJ) Kas Kelas ${escapeHtml(cfg.nama_kelas || '')}
              </h3>
              <p class="text-xs text-slate-600">
                Tahun Ajaran ${escapeHtml(cfg.tahun_ajaran || '-')} • Semester ${escapeHtml(cfg.semester || '-')} • Periode ${
                  state.lpjMonth === 'ALL'
                    ? `s.d. Minggu ke-${escapeHtml(String(summary.mingguAktif || 0))}`
                    : `Bulan ${escapeHtml(getMonthLabelIndo(state.lpjMonth))}`
                }
              </p>
            </div>
          </div>
          <div class="text-right text-[11px] text-slate-500 font-mono-num">
            <div>Dicetak: ${escapeHtml(todayFormatted)}</div>
            <div>Tarif: ${escapeHtml(formatRupiah(summary.tarifMingguan || 0))}/mg</div>
          </div>
        </div>

        <div>
          <h4 class="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            A. Rekapitulasi Saldo &amp; Cash Opname
          </h4>
          <table class="w-full text-xs border border-slate-300 border-collapse">
            <thead>
              <tr class="bg-slate-100">
                <th class="border border-slate-300 px-2.5 py-1.5 text-left font-semibold">Uraian</th>
                <th class="border border-slate-300 px-2.5 py-1.5 text-right font-semibold">Tunai</th>
                <th class="border border-slate-300 px-2.5 py-1.5 text-right font-semibold">Transfer/QRIS</th>
                <th class="border border-slate-300 px-2.5 py-1.5 text-right font-semibold">Jumlah</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="border border-slate-300 px-2.5 py-1">Saldo Awal</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(opname.saldoAwalTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(opname.saldoAwalNonTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(opname.saldoAwalTunai + opname.saldoAwalNonTunai))}</td>
              </tr>
              <tr>
                <td class="border border-slate-300 px-2.5 py-1">Penerimaan Iuran Kas Siswa</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(opname.iuranTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(opname.iuranNonTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(opname.iuranTunai + opname.iuranNonTunai))}</td>
              </tr>
              <tr>
                <td class="border border-slate-300 px-2.5 py-1">Pemasukan Lain &amp; Patungan</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(opname.pemasukanLainTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(opname.pemasukanLainNonTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(opname.pemasukanLainTunai + opname.pemasukanLainNonTunai))}</td>
              </tr>
              <tr>
                <td class="border border-slate-300 px-2.5 py-1">Total Pengeluaran Kas</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">(${escapeHtml(formatRupiah(opname.pengeluaranTunai))})</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">(${escapeHtml(formatRupiah(opname.pengeluaranNonTunai))})</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">(${escapeHtml(formatRupiah(opname.pengeluaranTunai + opname.pengeluaranNonTunai))})</td>
              </tr>
              <tr>
                <td class="border border-slate-300 px-2.5 py-1">Mutasi Antar-Dompet (Tarik/Setor Tunai)</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${netMutasiTunai >= 0 ? '+' : ''}${escapeHtml(formatRupiah(netMutasiTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">${netMutasiNonTunai >= 0 ? '+' : ''}${escapeHtml(formatRupiah(netMutasiNonTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1 text-right font-mono-num">Rp 0</td>
              </tr>
              <tr class="bg-slate-50 font-bold">
                <td class="border border-slate-300 px-2.5 py-1.5">Saldo Akhir Kas Kelas</td>
                <td class="border border-slate-300 px-2.5 py-1.5 text-right font-mono-num">${escapeHtml(formatRupiah(opname.saldoTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1.5 text-right font-mono-num">${escapeHtml(formatRupiah(opname.saldoNonTunai))}</td>
                <td class="border border-slate-300 px-2.5 py-1.5 text-right font-mono-num">${escapeHtml(formatRupiah(opname.saldoTotal))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div>
          <h4 class="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            B. Ringkasan Kepatuhan Iuran Siswa
          </h4>
          <div class="grid grid-cols-5 gap-2 text-center text-xs border border-slate-300 rounded-md p-2.5 bg-slate-50/50">
            <div>
              <div class="text-[10px] text-slate-500">Siswa Aktif</div>
              <div class="font-mono-num font-bold text-slate-900 mt-0.5">${escapeHtml(String(summary.jumlahSiswaAktif || 0))}</div>
            </div>
            <div>
              <div class="text-[10px] text-slate-500">Lunas</div>
              <div class="font-mono-num font-bold text-[#0D6E5C] mt-0.5">${escapeHtml(String(summary.jumlahLunas || 0))}</div>
            </div>
            <div>
              <div class="text-[10px] text-slate-500">Kurang / Menunggak</div>
              <div class="font-mono-num font-bold text-red-700 mt-0.5">${escapeHtml(String((summary.jumlahKurang || 0) + (summary.jumlahMenunggak || 0)))}</div>
            </div>
            <div>
              <div class="text-[10px] text-slate-500">Realisasi</div>
              <div class="font-mono-num font-bold text-slate-900 mt-0.5">${escapeHtml(String(summary.persentaseKepatuhan ?? 0))}%</div>
            </div>
            <div>
              <div class="text-[10px] text-slate-500">Total Tunggakan</div>
              <div class="font-mono-num font-bold text-red-700 mt-0.5">${escapeHtml(formatRupiah(summary.totalTunggakanAktif || 0))}</div>
            </div>
          </div>
        </div>

        <div>
          <h4 class="text-xs font-bold uppercase tracking-wider text-slate-800 mb-2">
            C. Rincian Pengeluaran Kas (${printExpenses.length} Transaksi)
          </h4>
          <table class="w-full text-xs border border-slate-300 border-collapse">
            <thead>
              <tr class="bg-slate-100">
                <th class="border border-slate-300 px-2 py-1 text-left font-semibold">Tanggal</th>
                <th class="border border-slate-300 px-2 py-1 text-left font-semibold">Kategori</th>
                <th class="border border-slate-300 px-2 py-1 text-left font-semibold">Uraian Pengeluaran</th>
                <th class="border border-slate-300 px-2 py-1 text-left font-semibold">Metode</th>
                <th class="border border-slate-300 px-2 py-1 text-left font-semibold">Audit</th>
                <th class="border border-slate-300 px-2 py-1 text-right font-semibold">Nominal</th>
              </tr>
            </thead>
            <tbody>
              ${
                printExpenses.length === 0
                  ? `<tr><td colspan="6" class="border border-slate-300 px-2 py-3 text-center text-slate-500">Tidak ada transaksi pengeluaran.</td></tr>`
                  : printExpenses
                      .map(
                        (ex) => `
                          <tr>
                            <td class="border border-slate-300 px-2 py-1 font-mono-num whitespace-nowrap">${escapeHtml(formatTanggalIndo(ex.tanggal))}</td>
                            <td class="border border-slate-300 px-2 py-1">${escapeHtml(ex.kategori)}</td>
                            <td class="border border-slate-300 px-2 py-1">${escapeHtml(ex.uraian)}</td>
                            <td class="border border-slate-300 px-2 py-1">${escapeHtml(ex.metode)}</td>
                            <td class="border border-slate-300 px-2 py-1">${escapeHtml(ex.statusAudit)}</td>
                            <td class="border border-slate-300 px-2 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(ex.nominal))}</td>
                          </tr>
                        `
                      )
                      .join('')
              }
              <tr class="bg-slate-50 font-bold">
                <td colspan="5" class="border border-slate-300 px-2 py-1 text-right">Total Pengeluaran ${state.lpjMonth === 'ALL' ? 'Kas' : getMonthLabelIndo(state.lpjMonth)}</td>
                <td class="border border-slate-300 px-2 py-1 text-right font-mono-num">${escapeHtml(formatRupiah(totalPrintedExpense))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="lpj-signature pt-4 grid grid-cols-2 gap-8 text-xs">
          <div class="text-center">
            <p class="text-slate-600">Mengetahui,</p>
            <p class="font-semibold text-slate-900">Wali Kelas ${escapeHtml(cfg.nama_kelas || '')}</p>
            <div class="h-16"></div>
            <p class="font-bold text-slate-900 underline underline-offset-4">${escapeHtml(cfg.wali_kelas || '..............................')}</p>
            <p class="font-mono-num text-[11px] text-slate-600 mt-0.5">NIP. ${escapeHtml(cfg.nip_wali_kelas || '-')}</p>
          </div>
          <div class="text-center">
            <p class="text-slate-600">${escapeHtml(cfg.kota_surat || 'Kota')}, ${escapeHtml(todayFormatted)}</p>
            <p class="font-semibold text-slate-900">Bendahara Kelas</p>
            <div class="h-16"></div>
            <p class="font-bold text-slate-900 underline underline-offset-4">${escapeHtml(cfg.bendahara || '..............................')}</p>
            <p class="font-mono-num text-[11px] text-slate-600 mt-0.5">NIS. ${escapeHtml(cfg.nis_bendahara || '-')}</p>
          </div>
        </div>
      </div>

      ${renderArchiveViewerSection(data.archives || [])}
    </div>
  `;

  $('lpj-archive-select')?.addEventListener('change', (e) => {
    state.selectedArchiveIdx = Number(e.target.value) || 0;
    renderAdminLaporanTab(root, data);
    refreshIcons();
  });

  $('lpj-month-filter')?.addEventListener('change', (e) => {
    state.lpjMonth = e.target.value || 'ALL';
    renderAdminLaporanTab(root, data);
    refreshIcons();
  });

  $('input-opname-fisik')?.addEventListener('input', (e) => {
    state.physicalCashInput = e.target.value;
    const diffContainer = $('opname-diff-result');
    if (!diffContainer) return;
    const val = state.physicalCashInput !== '' ? Number(state.physicalCashInput) : null;
    const diff = val !== null && !Number.isNaN(val) ? val - opname.saldoTunai : null;
    diffContainer.innerHTML =
      diff === null
        ? `<span class="text-xs text-slate-400">Masukkan nominal hasil hitung fisik uang tunai untuk membandingkan.</span>`
        : diff === 0
          ? `<span class="status-pill badge-lunas font-mono-num">Sesuai (Selisih Rp 0)</span>`
          : `<span class="status-pill ${diff > 0 ? 'badge-kurang' : 'badge-menunggak'} font-mono-num">Selisih ${diff > 0 ? '+' : ''}${escapeHtml(formatRupiah(diff))}</span>`;
  });

  $('input-opname-note')?.addEventListener('input', (e) => {
    state.opnameNote = e.target.value;
  });

  $('btn-save-opname')?.addEventListener('click', async () => {
    const rawFisik = state.physicalCashInput !== '' ? Number(state.physicalCashInput) : opname.saldoTunai;
    if (!Number.isFinite(rawFisik) || rawFisik < 0) {
      showToast('Masukkan nominal hitung fisik uang tunai yang valid.', 'error');
      return;
    }
    const btn = $('btn-save-opname');
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
    try {
      const res = await api.saveCashOpname(state.auth.pin, {
        fisikTunai: rawFisik,
        bukuTunai: opname.saldoTunai,
        bukuNonTunai: opname.saldoNonTunai,
        catatan: state.opnameNote.trim()
      });
      state.opnameNote = '';
      await applyAdminMutationResult(res, 'Berita acara Cash Opname berhasil disimpan ke arsip.');
    } catch (err) {
      showToast(err.message || 'Gagal menyimpan berita acara Cash Opname.', 'error');
      btn.disabled = false;
      btn.textContent = 'Simpan Berita Acara';
    }
  });

  $('btn-print-lpj')?.addEventListener('click', () => window.print());
  $('btn-export-xlsx')?.addEventListener('click', () => exportReportToExcel(data));
}

function renderArchiveViewerSection(archives) {
  if (!Array.isArray(archives) || archives.length === 0) return '';
  const idx = Math.min(Math.max(0, Number(state.selectedArchiveIdx) || 0), archives.length - 1);
  const arc = archives[idx] || archives[0];
  const s = arc.summary || {};
  return `
    <div class="no-print surface-card overflow-hidden">
      <div class="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 class="text-sm font-bold text-slate-900">Arsip Tutup Buku Semester / Tahun Ajaran (${archives.length})</h3>
          <p class="text-xs text-slate-500">Lihat ringkasan saldo &amp; riwayat transaksi periode sebelumnya secara read-only.</p>
        </div>
        <select id="lpj-archive-select" class="input-field !w-auto !py-2 text-xs font-medium">
          ${archives
            .map(
              (a, i) =>
                `<option value="${i}" ${i === idx ? 'selected' : ''}>${escapeHtml(a.tahun_ajaran || '-')} • Semester ${escapeHtml(a.semester || '-')} (${escapeHtml(formatTanggalIndo(String(a.closedAt || '').slice(0, 10), false))})</option>`
            )
            .join('')}
        </select>
      </div>
      <div class="p-5 space-y-4">
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p class="text-slate-500">Saldo Akhir Arsip</p>
            <p class="font-mono-num text-sm font-bold text-[#0D6E5C] mt-1">${escapeHtml(formatRupiah(s.saldoTotal || 0))}</p>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p class="text-slate-500">Total Iuran Terkumpul</p>
            <p class="font-mono-num text-sm font-bold text-slate-900 mt-1">${escapeHtml(formatRupiah((Number(s.iuranTunai) || 0) + (Number(s.iuranNonTunai) || 0)))}</p>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p class="text-slate-500">Total Pengeluaran Kas</p>
            <p class="font-mono-num text-sm font-bold text-red-700 mt-1">${escapeHtml(formatRupiah((Number(s.pengeluaranTunai) || 0) + (Number(s.pengeluaranNonTunai) || 0)))}</p>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p class="text-slate-500">Ditutup Oleh</p>
            <p class="font-semibold text-slate-900 mt-1 truncate">${escapeHtml(arc.closedBy || '-')}</p>
            <p class="font-mono-num text-[11px] text-slate-500">${(arc.iuran || []).length} iuran • ${(arc.kas || []).length} kas</p>
          </div>
        </div>
      </div>
    </div>
  `;
}

function exportReportToExcel(data) {
  if (!window.XLSX) {
    showToast('Pustaka SheetJS (XLSX) belum termuat. Periksa koneksi internet.', 'error');
    return;
  }

  const cfg = data.config || {};
  const summary = data.summary || {};
  const opname = calculateCashOpname(summary);
  const wb = window.XLSX.utils.book_new();

  const summaryRows = [
    { Komponen: 'Sekolah', Nilai: cfg.nama_sekolah || '-' },
    { Komponen: 'Kelas', Nilai: cfg.nama_kelas || '-' },
    { Komponen: 'Tahun Ajaran', Nilai: `${cfg.tahun_ajaran || '-'} (${cfg.semester || '-'})` },
    { Komponen: 'Tarif Mingguan', Nilai: summary.tarifMingguan || 0 },
    { Komponen: 'Minggu Aktif', Nilai: summary.mingguAktif || 0 },
    { Komponen: 'Saldo Awal Tunai', Nilai: opname.saldoAwalTunai },
    { Komponen: 'Saldo Awal Transfer/QRIS', Nilai: opname.saldoAwalNonTunai },
    { Komponen: 'Penerimaan Iuran Tunai', Nilai: opname.iuranTunai },
    { Komponen: 'Penerimaan Iuran Transfer/QRIS', Nilai: opname.iuranNonTunai },
    { Komponen: 'Pemasukan Lain Tunai', Nilai: opname.pemasukanLainTunai },
    { Komponen: 'Pemasukan Lain Transfer/QRIS', Nilai: opname.pemasukanLainNonTunai },
    { Komponen: 'Pengeluaran Tunai', Nilai: opname.pengeluaranTunai },
    { Komponen: 'Pengeluaran Transfer/QRIS', Nilai: opname.pengeluaranNonTunai },
    { Komponen: 'Mutasi Antar-Dompet (Ke Tunai)', Nilai: opname.mutasiKeTunai || 0 },
    { Komponen: 'Mutasi Antar-Dompet (Ke QRIS)', Nilai: opname.mutasiKeNonTunai || 0 },
    { Komponen: 'Saldo Akhir Tunai', Nilai: opname.saldoTunai },
    { Komponen: 'Saldo Akhir Transfer/QRIS', Nilai: opname.saldoNonTunai },
    { Komponen: 'Saldo Akhir Total', Nilai: opname.saldoTotal },
    { Komponen: 'Persentase Kepatuhan (%)', Nilai: summary.persentaseKepatuhan || 0 },
    { Komponen: 'Total Tunggakan Aktif', Nilai: summary.totalTunggakanAktif || 0 }
  ];

  const siswaRows = (data.students || []).map((s) => ({
    ID: s.studentId,
    NISN: s.nisn,
    Nama_Lengkap: s.namaLengkap,
    Gender: s.gender,
    No_WA: s.noWa,
    Status_Siswa: s.status,
    Minggu_Mulai: s.mingguMulai,
    Minggu_Wajib: s.mingguWajib,
    Minggu_Terbayar: s.mingguTerbayar,
    Total_Bayar: s.totalBayar,
    Sisa_Cicilan_Minggu: s.sisaCicilan,
    Tunggakan_Nominal: s.tunggakanNominal,
    Status_Iuran: s.statusBayar
  }));

  const iuranRows = (data.iuran || []).map((tx) => ({
    ID_Transaksi: tx.trxId,
    Tanggal: tx.tanggal,
    ID_Siswa: tx.studentId,
    Nominal_Bayar: tx.nominalBayar,
    Metode: tx.metode,
    Keterangan: tx.keterangan,
    Dicatat_Oleh: tx.dicatatOleh,
    Waktu_Catat: tx.createdAt
  }));

  const kasRows = (data.kas || []).map((k) => ({
    ID_Kas: k.kasId,
    Tanggal: k.tanggal,
    Jenis: k.jenis,
    Kategori: k.kategori,
    Uraian: k.uraian,
    Nominal: k.nominal,
    Metode: k.metode,
    Status_Audit: k.statusAudit,
    Catatan_Audit: k.catatanAudit || '',
    Link_Nota: k.linkFotoNota,
    Dicatat_Oleh: k.dicatatOleh
  }));

  const auditRows = (data.auditLogs || []).map((a) => ({
    ID_Log: a.logId,
    Timestamp: a.timestamp,
    Aktor: a.aktor,
    Aksi: a.aksi,
    Target_Tabel: a.targetTabel,
    Alasan: a.alasan
  }));

  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(summaryRows), 'Ringkasan_Kas');
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(siswaRows), 'Rekap_Iuran_Siswa');
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(iuranRows), 'Transaksi_Iuran');
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(kasRows), 'Buku_Kas_Umum');
  window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(auditRows), 'Audit_Log');

  const safeClass = String(cfg.nama_kelas || 'Kelas').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `LPJ_Kas_${safeClass}_${todayIsoDate()}.xlsx`;
  window.XLSX.writeFile(wb, fileName);
  showToast(`File ${fileName} berhasil diekspor.`, 'success');
}

/* ============================================================================
 * TAB 6: PENGATURAN AKUN & IDENTITAS (WALI KELAS vs BENDAHARA KELAS)
 * ============================================================================ */

function renderAdminPengaturanTab(root, data) {
  const cfg = data.config || DEFAULT_CONFIG_FALLBACK;
  const isBendahara = state.auth.role === 'Bendahara';
  const subRole = data.subRole || state.auth.role;
  const isParamLocked = String(cfg.kunci_parameter_kas || 'TIDAK').toUpperCase() === 'YA';

  if (!isBendahara) {
    // PENGATURAN AKUN WALI KELAS: Identitas + Tata Kelola Ketat + Kontrol Parameter Kas + Tutup Buku
    const waliName = cfg.wali_kelas || 'Wali Kelas';
    root.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form id="form-wali-settings" class="lg:col-span-8 surface-card p-6 space-y-6">
          <div class="pb-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-3.5">
              <div id="preview-avatar-wali" class="profile-avatar-lg">${escapeHtml(getInitials(waliName))}</div>
              <div>
                <span class="status-pill badge-nontunai">Pengaturan Akun Wali Kelas</span>
                <h2 class="text-base font-bold text-slate-900 mt-1">Identitas Wali Kelas &amp; Tata Kelola Kas</h2>
                <p class="text-xs text-slate-500">
                  Kelola identitas resmi, notifikasi email audit, penguncian saldo awal &amp; periode buku, serta hak akses sandi.
                </p>
              </div>
            </div>
          </div>

          <!-- Bagian 1: Identitas Wali Kelas -->
          <div class="space-y-3.5">
            <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">
              1. Identitas Resmi Wali Kelas
            </h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap &amp; Gelar Wali Kelas</label>
                <input id="input-wali-nama" name="wali_kelas" type="text" value="${escapeHtml(cfg.wali_kelas || '')}" placeholder="Contoh: Drs. Hendra Wijaya, M.Pd." class="input-field" required />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">NIP / NUPTK Wali Kelas</label>
                <input name="nip_wali_kelas" type="text" value="${escapeHtml(cfg.nip_wali_kelas || '')}" placeholder="Contoh: 19780412 200501 1 008" class="input-field font-mono-num" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Nomor WhatsApp Wali Kelas</label>
                <input name="wa_wali_kelas" type="text" inputmode="tel" value="${escapeHtml(cfg.wa_wali_kelas || '')}" placeholder="0812..." class="input-field font-mono-num" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Email Notifikasi Audit (Opsional)</label>
                <input name="email_wali_kelas" type="email" value="${escapeHtml(cfg.email_wali_kelas || '')}" placeholder="email@sekolah.sch.id (kirim notif pengeluaran baru)" class="input-field text-xs" />
              </div>
            </div>
          </div>

          <!-- Bagian 2: Identitas Sekolah & Parameter Kas (Otoritas Wali Kelas) -->
          <div class="pt-4 border-t border-slate-200 space-y-3.5">
            <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">
              2. Identitas Sekolah, Kelas, &amp; Parameter Kas
            </h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div class="sm:col-span-2">
                <label class="block text-xs font-semibold text-slate-700 mb-1">Nama Sekolah (SMA / SMK)</label>
                <input name="nama_sekolah" type="text" value="${escapeHtml(cfg.nama_sekolah || '')}" class="input-field" required />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Nama Kelas</label>
                <input name="nama_kelas" type="text" value="${escapeHtml(cfg.nama_kelas || '')}" class="input-field" required />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Tahun Ajaran</label>
                <input name="tahun_ajaran" type="text" value="${escapeHtml(cfg.tahun_ajaran || '')}" class="input-field font-mono-num" required />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Semester</label>
                <select name="semester" class="input-field">
                  <option value="Ganjil" ${cfg.semester === 'Ganjil' ? 'selected' : ''}>Ganjil</option>
                  <option value="Genap" ${cfg.semester === 'Genap' ? 'selected' : ''}>Genap</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Kota Pengesahan LPJ</label>
                <input name="kota_surat" type="text" value="${escapeHtml(cfg.kota_surat || '')}" class="input-field" required />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Tarif Mingguan (Rp)</label>
                <input name="tarif_mingguan" type="number" min="0" value="${escapeHtml(cfg.tarif_mingguan || '0')}" class="input-field font-mono-num" required />
                <p class="text-[10px] text-slate-400 mt-1">Berlaku mulai minggu berjalan &amp; ke depan (tidak surut).</p>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Minggu Aktif</label>
                <input name="minggu_aktif" type="number" min="0" value="${escapeHtml(cfg.minggu_aktif || '0')}" class="input-field font-mono-num" required />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Saldo Awal Tunai (Rp)</label>
                <input name="saldo_awal_tunai" type="number" min="0" value="${escapeHtml(cfg.saldo_awal_tunai || '0')}" class="input-field font-mono-num" required />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Saldo Awal QRIS/TF (Rp)</label>
                <input name="saldo_awal_nontunai" type="number" min="0" value="${escapeHtml(cfg.saldo_awal_nontunai || '0')}" class="input-field font-mono-num" required />
              </div>
            </div>
          </div>

          <!-- Bagian 3: Kontrol Keamanan & Penguncian Pembukuan -->
          <div class="pt-4 border-t border-slate-200 space-y-3.5">
            <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">
              3. Penguncian Pembukuan &amp; Privasi Nota Drive
            </h3>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Kunci Saldo Awal &amp; Tarif?</label>
                <select name="kunci_parameter_kas" class="input-field text-xs">
                  <option value="TIDAK" ${!isParamLocked ? 'selected' : ''}>Tidak (Bendahara boleh ubah)</option>
                  <option value="YA" ${isParamLocked ? 'selected' : ''}>Ya (Kunci ketat oleh Wali Kelas)</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Kunci Transaksi s.d. Tanggal</label>
                <input name="tanggal_kunci_buku" type="date" value="${escapeHtml(cfg.tanggal_kunci_buku || '')}" class="input-field font-mono-num text-xs" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Privasi Foto Nota Drive</label>
                <select name="nota_drive_publik" class="input-field text-xs">
                  <option value="LINK" ${cfg.nota_drive_publik !== 'PRIVATE' ? 'selected' : ''}>Siapa saja dengan link (Pratinjau cepat)</option>
                  <option value="PRIVATE" ${cfg.nota_drive_publik === 'PRIVATE' ? 'selected' : ''}>Privat (Hanya akun Google pemilik Drive)</option>
                </select>
              </div>
            </div>
          </div>

          <!-- Bagian 4: Keamanan Password -->
          <div class="pt-4 border-t border-slate-200 space-y-3.5">
            <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">
              4. Keamanan Password Wali Kelas &amp; Reset Bendahara
            </h3>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Ganti Password Wali Kelas</label>
                <input name="pin_wali_kelas" type="password" placeholder="Kosongkan jika tetap" class="input-field font-mono-num" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Reset Password Bendahara 1</label>
                <input name="pin_bendahara" type="password" placeholder="Kosongkan jika tetap" class="input-field font-mono-num" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">Reset Password Bendahara 2</label>
                <input name="pin_bendahara_2" type="password" placeholder="Kosongkan jika tidak dipakai" class="input-field font-mono-num" />
              </div>
              <div class="sm:col-span-3">
                <label class="block text-xs font-semibold text-slate-700 mb-1">Catatan Perubahan (Audit Log)</label>
                <input name="alasan" type="text" placeholder="Contoh: Penguncian buku kas bulan Desember &amp; pembaruan profil" class="input-field" />
              </div>
            </div>
          </div>

          <div class="pt-2 flex flex-wrap items-center justify-between gap-3">
            <button id="btn-close-semester-book" type="button" class="btn-secondary !text-rose-700 !border-rose-200 hover:!bg-rose-50 !text-xs">
              <i data-lucide="archive" class="w-4 h-4"></i>
              <span>Tutup Buku &amp; Ganti Semester</span>
            </button>
            <button id="btn-save-wali-settings" type="submit" class="btn-emerald">
              <i data-lucide="save" class="w-4 h-4"></i>
              <span>Simpan Pengaturan Wali Kelas</span>
            </button>
          </div>
        </form>

        <!-- Panel Samping: Referensi Bendahara Aktif -->
        <div class="lg:col-span-4 space-y-4">
          <div class="surface-card p-5 space-y-4">
            <div class="flex items-center justify-between">
              <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">Mitra Pengurus Kelas</h3>
              <span class="status-pill badge-lunas">Bendahara Aktif</span>
            </div>
            <div class="flex items-center gap-3">
              <span class="student-avatar">${escapeHtml(getInitials(cfg.bendahara || 'BK'))}</span>
              <div class="min-w-0">
                <p class="text-sm font-bold text-slate-900 truncate">${escapeHtml(cfg.bendahara || 'Belum diatur')}</p>
                <p class="font-mono-num text-xs text-slate-500">Bendahara 1 • NIS: ${escapeHtml(cfg.nis_bendahara || '-')}</p>
              </div>
            </div>
            ${
              cfg.bendahara_2
                ? `
              <div class="flex items-center gap-3 pt-2 border-t border-slate-100">
                <span class="student-avatar">${escapeHtml(getInitials(cfg.bendahara_2))}</span>
                <div class="min-w-0">
                  <p class="text-sm font-bold text-slate-900 truncate">${escapeHtml(cfg.bendahara_2)}</p>
                  <p class="font-mono-num text-xs text-slate-500">Bendahara 2 • NIS: ${escapeHtml(cfg.nis_bendahara_2 || '-')}</p>
                </div>
              </div>
            `
                : ''
            }
            <div class="pt-3 border-t border-slate-100 space-y-2 text-xs">
              <div class="flex justify-between gap-2">
                <span class="text-slate-500">WhatsApp Bendahara 1</span>
                <span class="font-mono-num font-medium text-slate-800">${escapeHtml(cfg.wa_bendahara || '-')}</span>
              </div>
              <div class="flex justify-between gap-2">
                <span class="text-slate-500">Tarif Iuran / Minggu</span>
                <span class="font-mono-num font-semibold text-[#0D6E5C]">${escapeHtml(formatRupiah(cfg.tarif_mingguan || 0))}</span>
              </div>
              <div class="flex justify-between gap-2">
                <span class="text-slate-500">Minggu Aktif</span>
                <span class="font-mono-num font-semibold text-slate-900">Minggu ke-${escapeHtml(String(cfg.minggu_aktif || 0))}</span>
              </div>
              ${
                cfg.info_rekening
                  ? `
                <div class="pt-2 border-t border-slate-100">
                  <span class="text-slate-500 block mb-0.5">Rekening / QRIS Kelas:</span>
                  <p class="font-medium text-slate-800">${escapeHtml(cfg.info_rekening)}</p>
                </div>
              `
                  : ''
              }
            </div>
          </div>

          <div class="rounded-xl bg-slate-900 text-slate-200 p-5 space-y-2 border border-slate-800">
            <div class="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <i data-lucide="shield-check" class="w-4 h-4"></i>
              <span>Hak Akses &amp; Tata Kelola Wali Kelas</span>
            </div>
            <p class="text-xs text-slate-300 leading-relaxed">
              Wali Kelas dapat mengunci Saldo Awal/Tarif dan mengunci tanggal periode buku, memverifikasi pengeluaran/rencana belanja, mengelola data siswa, serta melakukan Tutup Buku Semester otomatis.
            </p>
          </div>
        </div>
      </div>
    `;

    $('input-wali-nama')?.addEventListener('input', (e) => {
      const av = $('preview-avatar-wali');
      if (av) av.textContent = getInitials(e.target.value || 'WK');
    });

    $('btn-close-semester-book')?.addEventListener('click', () =>
      openCloseSemesterModal(cfg, data.summary || {})
    );

    $('form-wali-settings')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const updates = {};
      const keys = [
        'wali_kelas',
        'nip_wali_kelas',
        'wa_wali_kelas',
        'email_wali_kelas',
        'nama_sekolah',
        'nama_kelas',
        'tahun_ajaran',
        'semester',
        'kota_surat',
        'tarif_mingguan',
        'minggu_aktif',
        'saldo_awal_tunai',
        'saldo_awal_nontunai',
        'kunci_parameter_kas',
        'tanggal_kunci_buku',
        'nota_drive_publik',
        'pin_wali_kelas',
        'pin_bendahara',
        'pin_bendahara_2'
      ];
      keys.forEach((k) => {
        const val = String(fd.get(k) || '').trim();
        if (
          (k === 'pin_wali_kelas' || k === 'pin_bendahara' || k === 'pin_bendahara_2') &&
          val === ''
        ) {
          return;
        }
        updates[k] = val;
      });

      const alasan =
        String(fd.get('alasan') || '').trim() || 'Pembaruan profil & tata kelola oleh Wali Kelas';

      const btn = $('btn-save-wali-settings');
      btn.disabled = true;
      btn.innerHTML = '<span>Menyimpan...</span>';

      try {
        const res = await api.updateConfig(state.auth.pin, { updates, alasan });
        const nextPin = updates.pin_wali_kelas || state.auth.pin;
        const nextActor =
          res?.actorLabel || `Wali Kelas (${updates.wali_kelas || cfg.wali_kelas || 'Auditor'})`;
        saveSession(nextPin, 'Wali Kelas', nextActor);
        await applyAdminMutationResult(res, 'Identitas & tata kelola Wali Kelas berhasil disimpan.');
      } catch (err) {
        if (err.code === 'FORBIDDEN' && (updates.pin_wali_kelas || updates.pin_bendahara)) {
          try {
            const pinRes = await api.updateSecurityPins(state.auth.pin, {
              pin_wali_kelas: updates.pin_wali_kelas || '',
              pin_bendahara: updates.pin_bendahara || '',
              alasan
            });
            if (updates.pin_wali_kelas) {
              saveSession(updates.pin_wali_kelas, 'Wali Kelas', state.auth.actorLabel);
            }
            await applyAdminMutationResult(
              pinRes,
              'Password disimpan. Perbarui Deploy Kode.gs (New Version) agar pengaturan lengkap ikut aktif.'
            );
            return;
          } catch (innerErr) {
            showToast(innerErr.message || 'Gagal memperbarui password.', 'error');
          }
        } else {
          showToast(err.message || 'Gagal menyimpan pengaturan Wali Kelas.', 'error');
        }
      } finally {
        const currentBtn = $('btn-save-wali-settings');
        if (currentBtn) {
          currentBtn.disabled = false;
          currentBtn.innerHTML =
            '<i data-lucide="save" class="w-4 h-4"></i><span>Simpan Pengaturan Wali Kelas</span>';
          refreshIcons();
        }
      }
    });
    return;
  }

  // PENGATURAN AKUN BENDAHARA KELAS (Mendukung Bendahara 1 & Bendahara 2 + status kunci Wali Kelas)
  const bendaharaName = extractDisplayName('Bendahara', cfg, subRole);
  const lockAttr = isParamLocked ? 'disabled' : '';
  const lockClass = isParamLocked ? 'input-field font-mono-num bg-slate-100 text-slate-500 cursor-not-allowed' : 'input-field font-mono-num';

  root.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <form id="form-admin-config" class="lg:col-span-8 surface-card p-6 space-y-6">
        <div class="pb-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3.5">
            <div id="preview-avatar-bendahara" class="profile-avatar-lg">${escapeHtml(getInitials(bendaharaName))}</div>
            <div>
              <span class="status-pill badge-lunas">${subRole === 'Bendahara 2' ? 'Akun Bendahara 2' : 'Pengaturan Akun Bendahara Kelas'}</span>
              <h2 class="text-base font-bold text-slate-900 mt-1">Identitas Bendahara &amp; Parameter Kas</h2>
              <p class="text-xs text-slate-500">
                Kelola profil Bendahara 1 &amp; Bendahara 2, rekening/QRIS kelas, parameter kas, serta keamanan password.
              </p>
            </div>
          </div>
        </div>

        <!-- Bagian 1: Identitas Bendahara 1 & Bendahara 2 -->
        <div class="space-y-3.5">
          <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">
            1. Identitas Bendahara Kelas (Bendahara 1 &amp; Opsional Bendahara 2)
          </h3>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap Bendahara 1</label>
              <input id="input-bendahara-nama" name="bendahara" type="text" value="${escapeHtml(cfg.bendahara || '')}" placeholder="Contoh: Nadia Kusuma" class="input-field" required />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">NIS / NISN Bendahara 1</label>
              <input name="nis_bendahara" type="text" value="${escapeHtml(cfg.nis_bendahara || '')}" placeholder="Contoh: 242510042" class="input-field font-mono-num" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Nomor WhatsApp Bendahara 1</label>
              <input name="wa_bendahara" type="text" inputmode="tel" value="${escapeHtml(cfg.wa_bendahara || '')}" placeholder="0812..." class="input-field font-mono-num" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Info Rekening / E-Wallet / QRIS Kelas</label>
              <input name="info_rekening" type="text" value="${escapeHtml(cfg.info_rekening || '')}" placeholder="Contoh: BRI 7410xxx / DANA 0812xxx a.n. Nadia" class="input-field" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Nama Bendahara 2 (Opsional)</label>
              <input name="bendahara_2" type="text" value="${escapeHtml(cfg.bendahara_2 || '')}" placeholder="Kosongkan jika hanya 1 bendahara" class="input-field" />
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">NIS Bendahara 2</label>
                <input name="nis_bendahara_2" type="text" value="${escapeHtml(cfg.nis_bendahara_2 || '')}" class="input-field font-mono-num" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-slate-700 mb-1">WA Bendahara 2</label>
                <input name="wa_bendahara_2" type="text" inputmode="tel" value="${escapeHtml(cfg.wa_bendahara_2 || '')}" class="input-field font-mono-num" />
              </div>
            </div>
          </div>
        </div>

        <!-- Bagian 2: Parameter Kas & Saldo Awal -->
        <div class="pt-4 border-t border-slate-200 space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">
              2. Parameter Iuran &amp; Saldo Awal Kas
            </h3>
            ${
              isParamLocked
                ? '<span class="status-pill badge-pending !text-[10px]">Dikunci oleh Wali Kelas</span>'
                : ''
            }
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Tarif Mingguan (Rp)</label>
              <input name="tarif_mingguan" type="number" min="0" value="${escapeHtml(cfg.tarif_mingguan || '0')}" class="${lockClass}" ${lockAttr} required />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Minggu Aktif</label>
              <input name="minggu_aktif" type="number" min="0" value="${escapeHtml(cfg.minggu_aktif || '0')}" class="${lockClass}" ${lockAttr} required />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Saldo Awal Tunai (Rp)</label>
              <input name="saldo_awal_tunai" type="number" min="0" value="${escapeHtml(cfg.saldo_awal_tunai || '0')}" class="${lockClass}" ${lockAttr} required />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Saldo Awal QRIS/TF (Rp)</label>
              <input name="saldo_awal_nontunai" type="number" min="0" value="${escapeHtml(cfg.saldo_awal_nontunai || '0')}" class="${lockClass}" ${lockAttr} required />
            </div>
          </div>
        </div>

        <!-- Bagian 3: Identitas Kelas & Folder Drive -->
        <div class="pt-4 border-t border-slate-200 space-y-3.5">
          <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">
            3. Identitas Kelas &amp; Penyimpanan Nota
          </h3>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Nama Sekolah</label>
              <input name="nama_sekolah" type="text" value="${escapeHtml(cfg.nama_sekolah || '')}" class="input-field" required />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Nama Kelas</label>
              <input name="nama_kelas" type="text" value="${escapeHtml(cfg.nama_kelas || '')}" class="input-field" required />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Kota Surat (LPJ)</label>
              <input name="kota_surat" type="text" value="${escapeHtml(cfg.kota_surat || '')}" class="input-field" required />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Tahun Ajaran</label>
              <input name="tahun_ajaran" type="text" value="${escapeHtml(cfg.tahun_ajaran || '')}" class="input-field font-mono-num" required />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Semester</label>
              <select name="semester" class="input-field">
                <option value="Ganjil" ${cfg.semester === 'Ganjil' ? 'selected' : ''}>Ganjil</option>
                <option value="Genap" ${cfg.semester === 'Genap' ? 'selected' : ''}>Genap</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">ID Folder Drive Nota</label>
              <input name="drive_folder_id_nota" type="text" value="${escapeHtml(cfg.drive_folder_id_nota || '')}" placeholder="Otomatis saat unggah nota" class="input-field font-mono-num text-xs" />
            </div>
          </div>
        </div>

        <!-- Bagian 4: Keamanan Password Bendahara 1 & Bendahara 2 -->
        <div class="pt-4 border-t border-slate-200 space-y-3.5">
          <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">
            4. Keamanan Password Akun Bendahara
          </h3>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Ganti Password Bendahara 1 (Opsional)</label>
              <input name="pin_bendahara" type="password" placeholder="Kosongkan jika tetap" class="input-field font-mono-num" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">Atur / Ganti Password Bendahara 2</label>
              <input name="pin_bendahara_2" type="password" placeholder="Pisahkan jejak Audit Log per bendahara" class="input-field font-mono-num" />
            </div>
            <div class="sm:col-span-2">
              <label class="block text-xs font-semibold text-slate-700 mb-1">Catatan Perubahan (Audit Log)</label>
              <input name="alasan" type="text" placeholder="Contoh: Pembaruan profil bendahara &amp; rekening QRIS" class="input-field" />
            </div>
          </div>
        </div>

        <div class="pt-2 flex justify-end">
          <button id="btn-save-config" type="submit" class="btn-emerald">
            <i data-lucide="save" class="w-4 h-4"></i>
            <span>Simpan Pengaturan Bendahara</span>
          </button>
        </div>
      </form>

      <!-- Panel Samping: Referensi Wali Kelas (Auditor) -->
      <div class="lg:col-span-4 space-y-4">
        <div class="surface-card p-5 space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">Pengawas &amp; Auditor</h3>
            <span class="status-pill badge-nontunai">Wali Kelas</span>
          </div>
          <div class="flex items-center gap-3">
            <span class="student-avatar">${escapeHtml(getInitials(cfg.wali_kelas || 'WK'))}</span>
            <div class="min-w-0">
              <p class="text-sm font-bold text-slate-900 truncate">${escapeHtml(cfg.wali_kelas || 'Belum diatur')}</p>
              <p class="font-mono-num text-xs text-slate-500">NIP: ${escapeHtml(cfg.nip_wali_kelas || '-')}</p>
            </div>
          </div>
          <div class="pt-3 border-t border-slate-100 space-y-2 text-xs">
            <div class="flex justify-between gap-2">
              <span class="text-slate-500">WhatsApp Wali Kelas</span>
              <span class="font-mono-num font-medium text-slate-800">${escapeHtml(cfg.wa_wali_kelas || '-')}</span>
            </div>
            ${
              cfg.tanggal_kunci_buku
                ? `<div class="flex justify-between gap-2">
                    <span class="text-slate-500">Periode Buku Dikunci</span>
                    <span class="font-mono-num font-semibold text-amber-800">s.d. ${escapeHtml(formatTanggalIndo(cfg.tanggal_kunci_buku))}</span>
                  </div>`
                : ''
            }
            <p class="text-[11px] text-slate-500 leading-relaxed pt-1">
              Identitas dan Password Wali Kelas dikelola secara terpisah melalui akun <strong>Wali Kelas</strong>.
            </p>
          </div>
        </div>

        <div class="rounded-xl bg-slate-900 text-slate-200 p-5 space-y-2 border border-slate-800">
          <div class="flex items-center gap-2 text-xs font-semibold text-emerald-300">
            <i data-lucide="wallet" class="w-4 h-4"></i>
            <span>Hak Akses Bendahara Kelas</span>
          </div>
          <p class="text-xs text-slate-300 leading-relaxed">
            Bendahara mengelola siswa, centang kas mingguan, patungan khusus, mutasi antar-dompet, dan pengeluaran kas. Gunakan Password Bendahara 2 jika ada dua bendahara agar Audit Log mencatat nama penginput secara terpisah.
          </p>
        </div>
      </div>
    </div>
  `;

  $('input-bendahara-nama')?.addEventListener('input', (e) => {
    const av = $('preview-avatar-bendahara');
    if (av) av.textContent = getInitials(e.target.value || 'BK');
  });

  $('form-admin-config')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const updates = {};
    const keys = [
      'bendahara',
      'nis_bendahara',
      'wa_bendahara',
      'bendahara_2',
      'nis_bendahara_2',
      'wa_bendahara_2',
      'info_rekening',
      'nama_sekolah',
      'nama_kelas',
      'kota_surat',
      'tahun_ajaran',
      'semester',
      'drive_folder_id_nota',
      'pin_bendahara',
      'pin_bendahara_2'
    ];
    if (!isParamLocked) {
      keys.push('tarif_mingguan', 'minggu_aktif', 'saldo_awal_tunai', 'saldo_awal_nontunai');
    }
    keys.forEach((k) => {
      const val = String(fd.get(k) || '').trim();
      if ((k === 'pin_bendahara' || k === 'pin_bendahara_2') && val === '') return;
      updates[k] = val;
    });

    const btn = $('btn-save-config');
    btn.disabled = true;
    btn.innerHTML = '<span>Menyimpan...</span>';

    try {
      const res = await api.updateConfig(state.auth.pin, {
        updates,
        alasan:
          String(fd.get('alasan') || '').trim() || 'Pembaruan profil Bendahara & konfigurasi kas'
      });
      const changedOwnPin =
        subRole === 'Bendahara 2' ? updates.pin_bendahara_2 : updates.pin_bendahara;
      const nextPin = changedOwnPin || state.auth.pin;
      const nextActor =
        res?.actorLabel || `Bendahara (${updates.bendahara || cfg.bendahara || 'Kelas'})`;
      saveSession(nextPin, 'Bendahara', nextActor);
      await applyAdminMutationResult(res, 'Identitas Bendahara & pengaturan kas berhasil disimpan.');
    } catch (err) {
      showToast(err.message || 'Gagal menyimpan pengaturan.', 'error');
      btn.disabled = false;
      btn.innerHTML =
        '<i data-lucide="save" class="w-4 h-4"></i><span>Simpan Pengaturan Bendahara</span>';
      refreshIcons();
    }
  });
}

function openCloseSemesterModal(cfg, summary) {
  const currSem = cfg.semester || 'Ganjil';
  const nextSemDefault = currSem === 'Ganjil' ? 'Genap' : 'Ganjil';
  openDynamicModal(`
    <div class="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
      <div>
        <span class="status-pill badge-ditolak mb-1">Aksi Tutup Buku Wali Kelas</span>
        <h3 class="text-base font-bold text-slate-900">Tutup Buku &amp; Arsipkan Semester ${escapeHtml(currSem)}</h3>
      </div>
      <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="form-close-semester" class="mt-4 space-y-3.5">
      <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-950 space-y-1">
        <p>Seluruh transaksi semester berjalan akan disalin ke tab <strong>Arsip_Iuran</strong> &amp; <strong>Arsip_Kas</strong> di Google Sheets.</p>
        <p class="font-mono-num">
          Saldo Akhir Tunai (<strong>${escapeHtml(formatRupiah(summary.saldoTunai || 0))}</strong>) &amp;
          QRIS (<strong>${escapeHtml(formatRupiah(summary.saldoNonTunai || 0))}</strong>)
          otomatis menjadi Saldo Awal semester berikutnya (Minggu Aktif direset ke Minggu ke-1).
        </p>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Semester Berikutnya</label>
          <select name="nextSemester" class="input-field">
            <option value="Ganjil" ${nextSemDefault === 'Ganjil' ? 'selected' : ''}>Ganjil</option>
            <option value="Genap" ${nextSemDefault === 'Genap' ? 'selected' : ''}>Genap</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Tahun Ajaran Baru</label>
          <input name="nextTahunAjaran" type="text" value="${escapeHtml(cfg.tahun_ajaran || '2026/2027')}" class="input-field font-mono-num" required />
        </div>
      </div>
      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">Berita Acara / Alasan Tutup Buku (Wajib)</label>
        <input name="alasan" type="text" placeholder="Contoh: Tutup buku akhir semester ganjil 2026/2027" class="input-field" required />
      </div>
      <div class="pt-2 flex justify-end gap-2">
        <button type="button" class="btn-close-dyn btn-secondary">Batal</button>
        <button id="btn-submit-close-sem" type="submit" class="btn-expense">Arsipkan &amp; Tutup Buku</button>
      </div>
    </form>
  `);
  document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
  $('form-close-semester')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = $('btn-submit-close-sem');
    btn.disabled = true;
    btn.textContent = 'Mengarsipkan Semester...';
    try {
      const res = await api.closeSemesterBook(state.auth.pin, {
        nextSemester: String(fd.get('nextSemester')),
        nextTahunAjaran: String(fd.get('nextTahunAjaran') || '').trim(),
        alasan: String(fd.get('alasan') || '').trim()
      });
      closeDynamicModal();
      await applyAdminMutationResult(
        res,
        `Semester ${currSem} berhasil ditutup & diarsipkan. Saldo akhir otomatis dipindahkan ke semester baru.`
      );
    } catch (err) {
      showToast(err.message || 'Gagal menutup buku semester.', 'error');
      btn.disabled = false;
      btn.textContent = 'Arsipkan & Tutup Buku';
    }
  });
}

/* ============================================================================
 * MODAL DINAMIS (SISWA CRUD, IMPOR, KAS + NOTA, AUDIT, KONFIRMASI)
 * ============================================================================ */

function openDynamicModal(innerHtml, maxWidthClass = 'max-w-lg') {
  const root = $('modal-root');
  if (!root) return;
  root.innerHTML = `
    <div id="dynamic-modal-backdrop" class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-panel ${maxWidthClass} p-6">${innerHtml}</div>
    </div>
  `;
  refreshIcons();
  $('dynamic-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target === $('dynamic-modal-backdrop')) closeDynamicModal();
  });
}

function closeDynamicModal() {
  const root = $('modal-root');
  if (root) root.innerHTML = '';
}

function openSiswaFormModal(existing) {
  const isEdit = Boolean(existing);
  const currentActiveWeek = Math.max(1, Number(state.adminData?.summary?.mingguAktif) || 1);

  openDynamicModal(`
    <div class="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
      <div>
        <h3 class="text-base font-bold text-slate-900">${isEdit ? 'Edit Data Siswa' : 'Tambah Siswa Baru'}</h3>
        <p class="text-xs text-slate-500 mt-0.5">${isEdit ? escapeHtml(existing.studentId) : 'ID siswa dibuat otomatis secara berurutan'}</p>
      </div>
      <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>

    <form id="form-siswa-modal" class="mt-4 space-y-3.5">
      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap</label>
        <input name="namaLengkap" type="text" value="${escapeHtml(existing?.namaLengkap || '')}" class="input-field" required />
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">NISN (Min. 4 digit)</label>
          <input name="nisn" type="text" inputmode="numeric" value="${escapeHtml(existing?.nisn || '')}" class="input-field font-mono-num" required />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Nomor WhatsApp Siswa</label>
          <input name="noWa" type="text" inputmode="tel" value="${escapeHtml(existing?.noWa || '')}" placeholder="0812..." class="input-field font-mono-num" />
        </div>
      </div>
      <div class="grid grid-cols-3 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Gender</label>
          <select name="gender" class="input-field">
            <option value="L" ${existing?.gender === 'L' ? 'selected' : ''}>L</option>
            <option value="P" ${existing?.gender === 'P' ? 'selected' : ''}>P</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Status</label>
          <select name="status" class="input-field">
            <option value="Aktif" ${!existing || existing.status === 'Aktif' ? 'selected' : ''}>Aktif</option>
            <option value="Dispensasi" ${existing?.status === 'Dispensasi' ? 'selected' : ''}>Dispensasi</option>
            <option value="Pindah" ${existing?.status === 'Pindah' ? 'selected' : ''}>Pindah</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1" title="Untuk siswa pindahan masuk di tengah semester">Mulai Minggu Ke-</label>
          <input name="mingguMulai" type="number" min="1" max="${currentActiveWeek + 52}" value="${escapeHtml(String(existing?.mingguMulai || 1))}" class="input-field font-mono-num" required />
        </div>
      </div>
      <p class="text-[11px] text-slate-500">
        Gunakan <strong>Mulai Minggu Ke-</strong> (default 1) jika ada siswa baru pindahan masuk di tengah semester agar minggu sebelumnya tidak dihitung menunggak.
      </p>
      ${
        isEdit
          ? `
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Alasan Perubahan (Opsional)</label>
          <input name="alasan" type="text" placeholder="Contoh: Perbaikan nomor WhatsApp" class="input-field" />
        </div>
      `
          : ''
      }
      <div class="pt-2 flex justify-end gap-2">
        <button type="button" class="btn-close-dyn btn-secondary">Batal</button>
        <button id="btn-submit-siswa" type="submit" class="btn-primary">${isEdit ? 'Simpan Perubahan' : 'Tambah Siswa'}</button>
      </div>
    </form>
  `);

  document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
  $('form-siswa-modal')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      namaLengkap: String(fd.get('namaLengkap') || '').trim(),
      nisn: String(fd.get('nisn') || '').trim(),
      noWa: String(fd.get('noWa') || '').trim(),
      gender: fd.get('gender'),
      status: fd.get('status'),
      mingguMulai: Math.max(1, parseInt(fd.get('mingguMulai'), 10) || 1),
      alasan: String(fd.get('alasan') || '').trim()
    };
    const btn = $('btn-submit-siswa');
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';

    try {
      const res = isEdit
        ? await api.updateSiswa(state.auth.pin, { studentId: existing.studentId, ...payload })
        : await api.createSiswa(state.auth.pin, payload);
      closeDynamicModal();
      await applyAdminMutationResult(
        res,
        isEdit ? 'Data siswa berhasil diperbarui.' : 'Siswa baru berhasil ditambahkan.'
      );
    } catch (err) {
      showToast(err.message || 'Gagal menyimpan data siswa.', 'error');
      btn.disabled = false;
      btn.textContent = isEdit ? 'Simpan Perubahan' : 'Tambah Siswa';
    }
  });
}

function openDeleteSiswaModal(student) {
  openReasonConfirmModal({
    title: 'Hapus Data Siswa (Soft Delete)',
    message: `Siswa ${student.namaLengkap} (${student.studentId}) akan dinonaktifkan dari daftar aktif. Riwayat transaksi iuran tetap tersimpan aman di spreadsheet.`,
    confirmLabel: 'Hapus Siswa',
    onConfirm: async (alasan) => {
      const res = await api.deleteSiswa(state.auth.pin, {
        studentId: student.studentId,
        alasan
      });
      await applyAdminMutationResult(res, `${student.namaLengkap} berhasil dihapus.`);
    }
  });
}

function openBulkImportSiswaModal() {
  openDynamicModal(`
    <div class="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
      <div>
        <h3 class="text-base font-bold text-slate-900">Impor Daftar Siswa (CSV / Excel)</h3>
        <p class="text-xs text-slate-500 mt-0.5">Unggah file .xlsx/.csv dengan kolom: NISN, Nama, Gender (L/P), No WA</p>
      </div>
      <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>

    <form id="form-bulk-siswa" class="mt-4 space-y-4">
      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">Pilih File Excel / CSV</label>
        <input id="input-bulk-file" type="file" accept=".xlsx,.xls,.csv" class="input-field text-xs" />
      </div>
      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">Atau Tempel Baris Data (NISN, Nama Lengkap, L/P, No WA)</label>
        <textarea id="input-bulk-text" rows="5" placeholder="0084512011, Raka Pratama, L, 081234567890&#10;0084512012, Sinta Dewi, P, 081234567891" class="input-field font-mono-num text-xs"></textarea>
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn-close-dyn btn-secondary">Batal</button>
        <button id="btn-submit-bulk" type="submit" class="btn-primary">Impor Sekarang</button>
      </div>
    </form>
  `);

  document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));

  $('input-bulk-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !window.XLSX) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rows = window.XLSX.utils.sheet_to_json(firstSheet, { header: 1 });
      const lines = rows
        .filter((r) => Array.isArray(r) && r.length >= 2)
        .filter((r, idx) => idx > 0 || /^\d{4,}$/.test(String(r[0] || '').replace(/\D/g, '')))
        .map((r) => `${r[0] || ''}, ${r[1] || ''}, ${r[2] || 'L'}, ${r[3] || ''}`);
      $('input-bulk-text').value = lines.join('\n');
    } catch (err) {
      showToast('Gagal membaca file Excel/CSV.', 'error');
    }
  });

  $('form-bulk-siswa')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = String($('input-bulk-text').value || '').trim();
    if (!raw) {
      showToast('Masukkan atau unggah minimal 1 baris data siswa.', 'error');
      return;
    }

    const students = raw
      .split(/\r?\n/)
      .map((line) => line.split(/[,;\t]/).map((c) => c.trim()))
      .filter((cols) => cols.length >= 2 && cols[1])
      .map((cols) => ({
        nisn: cols[0],
        namaLengkap: cols[1],
        gender: (cols[2] || 'L').toUpperCase(),
        noWa: cols[3] || '',
        status: 'Aktif',
        mingguMulai: 1
      }));

    if (students.length === 0) {
      showToast('Format baris tidak valid. Gunakan: NISN, Nama, L/P, No WA.', 'error');
      return;
    }

    const btn = $('btn-submit-bulk');
    btn.disabled = true;
    btn.textContent = 'Mengimpor...';
    try {
      const res = await api.bulkImportSiswa(state.auth.pin, { students });
      closeDynamicModal();
      await applyAdminMutationResult(
        res,
        `Berhasil mengimpor ${res.importedCount} siswa (${res.skipped?.length || 0} dilewati).`
      );
    } catch (err) {
      showToast(err.message || 'Gagal mengimpor siswa.', 'error');
      btn.disabled = false;
      btn.textContent = 'Impor Sekarang';
    }
  });
}

function openKasFormModal(defaultJenis = 'Pengeluaran', existing = null, options = {}) {
  const isEdit = Boolean(existing);
  const realisasikanRencana = Boolean(options.realisasikanRencana);
  let activeJenis = existing?.jenis || defaultJenis;
  let compressedNota = null;
  const summary = state.adminData?.summary || {};
  const saldoTunai = Number(summary.saldoTunai) || 0;
  const saldoNonTunai = Number(summary.saldoNonTunai) || 0;

  const renderCategoryOptions = (jenis, selected) =>
    (KAS_CATEGORIES[jenis] || ['Lain-lain'])
      .map(
        (cat) =>
          `<option value="${escapeHtml(cat)}" ${cat === selected ? 'selected' : ''}>${escapeHtml(cat)}</option>`
      )
      .join('');

  const getModalTitleText = (jenis) =>
    realisasikanRencana
      ? `Realisasikan Rencana ${existing.kasId}`
      : isEdit
        ? `Edit & Ajukan Ulang ${existing.kasId}`
        : jenis === 'Pengeluaran'
          ? 'Input Pengeluaran Kas Kelas'
          : jenis === 'Mutasi Kas'
            ? 'Mutasi Antar-Dompet (Tarik / Setor Tunai)'
            : 'Catat Pemasukan Lain';

  const getPillInfo = (jenis) => {
    if (jenis === 'Pengeluaran') return { cls: 'badge-menunggak', txt: 'Arus Kas Keluar' };
    if (jenis === 'Mutasi Kas') return { cls: 'badge-nontunai', txt: 'Perpindahan Saldo' };
    return { cls: 'badge-lunas', txt: 'Arus Kas Masuk' };
  };
  const pillInfo = getPillInfo(activeJenis);

  openDynamicModal(`
    <div class="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
      <div>
        <span id="kas-modal-pill" class="status-pill ${pillInfo.cls} mb-1">
          ${pillInfo.txt}
        </span>
        <h3 id="kas-modal-heading" class="text-base font-bold text-slate-900">
          ${escapeHtml(getModalTitleText(activeJenis))}
        </h3>
        <p class="font-mono-num text-[11px] text-slate-500 mt-0.5">
          Saldo Dompet — Tunai: <strong>${escapeHtml(formatRupiah(saldoTunai))}</strong> • QRIS/TF: <strong>${escapeHtml(formatRupiah(saldoNonTunai))}</strong>
        </p>
      </div>
      <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>

    ${
      existing?.statusAudit === 'Ditolak' && existing?.catatanAudit
        ? `<div class="mt-3 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
            <strong>Alasan Penolakan Wali Kelas:</strong> ${escapeHtml(existing.catatanAudit)}
          </div>`
        : ''
    }

    <form id="form-kas-modal" class="mt-4 space-y-3.5">
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Jenis Transaksi</label>
          <select id="kas-jenis-select" name="jenis" class="input-field font-medium">
            <option value="Pengeluaran" ${activeJenis === 'Pengeluaran' ? 'selected' : ''}>Pengeluaran Kas</option>
            <option value="Pemasukan Lain" ${activeJenis === 'Pemasukan Lain' ? 'selected' : ''}>Pemasukan Lain</option>
            <option value="Mutasi Kas" ${activeJenis === 'Mutasi Kas' ? 'selected' : ''}>Mutasi Antar-Dompet</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Tanggal Transaksi</label>
          <input name="tanggal" type="date" value="${escapeHtml(existing?.tanggal || todayIsoDate())}" class="input-field font-mono-num" required />
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Kategori</label>
          <select id="kas-kategori-select" name="kategori" class="input-field">
            ${renderCategoryOptions(activeJenis, existing?.kategori)}
          </select>
        </div>
        <div>
          <label id="kas-metode-label" class="block text-xs font-semibold text-slate-700 mb-1">
            ${activeJenis === 'Mutasi Kas' ? 'Dompet Sumber Dana' : 'Sumber / Metode Dana'}
          </label>
          <select id="kas-metode-select" name="metode" class="input-field">
            <option value="Tunai" ${!existing || existing.metode === 'Tunai' ? 'selected' : ''}>Kas Tunai (Fisik)</option>
            <option value="Transfer-QRIS" ${existing?.metode === 'Transfer-QRIS' ? 'selected' : ''}>Rekening / Transfer-QRIS</option>
          </select>
        </div>
      </div>

      <div id="kas-mutasi-hint" class="${activeJenis === 'Mutasi Kas' ? '' : 'hidden'} rounded-lg bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-900">
        Jika Dompet Sumber <strong>Rekening / Transfer-QRIS</strong>, maka saldo dipindahkan ke <strong>Kas Tunai</strong> (Tarik Tunai), dan sebaliknya.
      </div>

      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">Nominal Rupiah (Rp)</label>
        <input id="kas-nominal-input" name="nominal" type="number" min="1" value="${escapeHtml(existing?.nominal ? String(existing.nominal) : '')}" placeholder="Contoh: 45000" class="input-field font-mono-num text-base font-semibold" required />
      </div>

      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">Uraian / Keperluan</label>
        <input id="kas-uraian-input" name="uraian" type="text" value="${escapeHtml(options.prefillUraian || existing?.uraian || '')}" placeholder="Contoh: Pembelian spidol, fotokopi, atau tarik tunai saldo QRIS" class="input-field" required />
      </div>

      <div id="kas-pengeluaran-opts" class="${activeJenis === 'Pengeluaran' && !realisasikanRencana ? '' : 'hidden'} space-y-2 rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
        <label class="flex items-start gap-2 cursor-pointer">
          <input id="kas-check-rencana" type="checkbox" name="isRencana" ${existing?.statusAudit === 'Rencana' ? 'checked' : ''} class="mt-0.5 rounded border-slate-300" />
          <span>
            <strong class="text-slate-800">Ajukan sebagai Rencana Belanja (Pra-Pengeluaran)</strong>
            <span class="block text-[11px] text-slate-500">Minta izin Wali Kelas terlebih dahulu sebelum uang dibelanjakan (belum memotong saldo kas).</span>
          </span>
        </label>
        <label class="flex items-start gap-2 cursor-pointer">
          <input id="kas-check-talangan" type="checkbox" name="izinkanDanaTalangan" class="mt-0.5 rounded border-slate-300" />
          <span>
            <strong class="text-slate-800">Izinkan Dana Talangan / Reimburse Bendahara</strong>
            <span class="block text-[11px] text-slate-500">Centang bila saldo dompet saat ini kurang dan Bendahara menalangi uang pribadi terlebih dahulu.</span>
          </span>
        </label>
      </div>

      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <label for="kas-nota-file" class="text-xs font-semibold text-slate-700">
            Lampiran Foto Nota / Struk <span id="kas-nota-req-label" class="text-slate-500 font-normal">(Disarankan — Opsional)</span>
          </label>
          <span class="text-[11px] text-slate-400">Kompres otomatis ke Drive</span>
        </div>
        <label for="kas-nota-file" class="upload-dropzone block">
          <input id="kas-nota-file" type="file" accept="image/*,application/pdf" class="hidden" />
          <div class="flex flex-col items-center justify-center gap-1">
            <i data-lucide="upload-cloud" class="w-5 h-5 text-[#0D6E5C]"></i>
            <span class="text-xs font-semibold text-slate-700">Klik untuk memilih foto nota atau PDF</span>
            <span class="text-[11px] text-slate-500">Kosongkan bila pengeluaran kecil tanpa struk fisik / rencana belanja</span>
          </div>
        </label>
        <div id="kas-nota-preview-box" class="${existing?.linkFotoNota ? '' : 'hidden'} text-xs text-slate-600 pt-1">
          ${existing?.linkFotoNota ? 'Nota sebelumnya sudah tersimpan. Pilih file baru hanya jika ingin mengganti.' : ''}
        </div>
      </div>

      ${
        isEdit
          ? `
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Alasan ${realisasikanRencana ? 'Realisasi' : 'Koreksi'} (Wajib)</label>
          <input name="alasan" type="text" value="${realisasikanRencana ? 'Realisasi belanja sesuai rencana yang diizinkan' : ''}" placeholder="Contoh: Perbaikan nominal atau melengkapi foto nota" class="input-field" required />
        </div>
      `
          : ''
      }

      <div class="pt-2 flex justify-end gap-2">
        <button type="button" class="btn-close-dyn btn-secondary">Batal</button>
        <button id="btn-submit-kas" type="submit" class="${activeJenis === 'Pengeluaran' ? 'btn-expense' : activeJenis === 'Mutasi Kas' ? 'btn-primary' : 'btn-emerald'}">
          <i data-lucide="save" class="w-4 h-4"></i>
          <span id="btn-submit-kas-label">${realisasikanRencana ? 'Simpan Realisasi & Ajukan Audit' : isEdit ? 'Simpan & Ajukan Audit' : activeJenis === 'Pengeluaran' ? 'Simpan Pengeluaran' : activeJenis === 'Mutasi Kas' ? 'Simpan Mutasi Dompet' : 'Simpan Pemasukan'}</span>
        </button>
      </div>
    </form>
  `);

  document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
  setTimeout(() => $('kas-nominal-input')?.focus(), 60);

  $('kas-jenis-select')?.addEventListener('change', (e) => {
    activeJenis = e.target.value;
    const catSelect = $('kas-kategori-select');
    if (catSelect) catSelect.innerHTML = renderCategoryOptions(activeJenis, '');
    const heading = $('kas-modal-heading');
    if (heading) heading.textContent = getModalTitleText(activeJenis);
    const pill = $('kas-modal-pill');
    const p = getPillInfo(activeJenis);
    if (pill) {
      pill.textContent = p.txt;
      pill.className = `status-pill ${p.cls} mb-1`;
    }
    const metLbl = $('kas-metode-label');
    if (metLbl) {
      metLbl.textContent =
        activeJenis === 'Mutasi Kas' ? 'Dompet Sumber Dana' : 'Sumber / Metode Dana';
    }
    $('kas-mutasi-hint')?.classList.toggle('hidden', activeJenis !== 'Mutasi Kas');
    $('kas-pengeluaran-opts')?.classList.toggle(
      'hidden',
      activeJenis !== 'Pengeluaran' || realisasikanRencana
    );
    const submitBtn = $('btn-submit-kas');
    if (submitBtn) {
      submitBtn.className =
        activeJenis === 'Pengeluaran'
          ? 'btn-expense'
          : activeJenis === 'Mutasi Kas'
            ? 'btn-primary'
            : 'btn-emerald';
    }
    const submitLbl = $('btn-submit-kas-label');
    if (submitLbl && !isEdit) {
      submitLbl.textContent =
        activeJenis === 'Pengeluaran'
          ? 'Simpan Pengeluaran'
          : activeJenis === 'Mutasi Kas'
            ? 'Simpan Mutasi Dompet'
            : 'Simpan Pemasukan';
    }
  });

  $('kas-nota-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    const previewBox = $('kas-nota-preview-box');
    if (!file) {
      compressedNota = null;
      return;
    }

    previewBox.classList.remove('hidden');
    previewBox.innerHTML = `<span class="text-slate-500">Mengompres gambar nota...</span>`;

    try {
      compressedNota = await compressReceiptFile(file);
      const isImg = compressedNota.mimeType.startsWith('image/');
      previewBox.innerHTML = `
        <div class="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg p-2">
          <div class="flex items-center gap-3 min-w-0">
            ${
              isImg
                ? `<img src="${escapeHtml(compressedNota.base64)}" alt="Pratinjau Nota" class="w-12 h-12 rounded object-cover border border-slate-200" />`
                : `<div class="w-12 h-12 rounded bg-slate-100 flex items-center justify-center text-xs font-mono-num">PDF</div>`
            }
            <div class="min-w-0 text-[11px]">
              <p class="font-semibold text-slate-800 truncate">${escapeHtml(compressedNota.fileName)}</p>
              <p class="font-mono-num text-[#0D6E5C]">
                Siap diunggah: ${formatBytes(compressedNota.originalSize)} → ${formatBytes(compressedNota.compressedSize)}
              </p>
            </div>
          </div>
          <button id="btn-clear-nota-file" type="button" class="text-xs text-slate-400 hover:text-rose-600 px-2 py-1 cursor-pointer">Hapus</button>
        </div>
      `;
      $('btn-clear-nota-file')?.addEventListener('click', () => {
        compressedNota = null;
        const fileInp = $('kas-nota-file');
        if (fileInp) fileInp.value = '';
        previewBox.classList.add('hidden');
        previewBox.innerHTML = '';
      });
    } catch (err) {
      compressedNota = null;
      previewBox.innerHTML = `<span class="text-rose-600">${escapeHtml(err.message)}</span>`;
    }
  });

  $('form-kas-modal')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const jenis = String(fd.get('jenis'));

    const payload = {
      jenis,
      tanggal: String(fd.get('tanggal')),
      kategori: String(fd.get('kategori')),
      metode: String(fd.get('metode')),
      nominal: Number(fd.get('nominal')),
      uraian: String(fd.get('uraian') || '').trim(),
      alasan: String(fd.get('alasan') || '').trim(),
      isRencana: Boolean($('kas-check-rencana')?.checked) && !realisasikanRencana,
      izinkanDanaTalangan: Boolean($('kas-check-talangan')?.checked),
      realisasikanRencana
    };

    if (compressedNota) {
      payload.notaFile = {
        base64: compressedNota.base64,
        mimeType: compressedNota.mimeType,
        fileName: compressedNota.fileName
      };
    }

    const btn = $('btn-submit-kas');
    btn.disabled = true;
    btn.innerHTML = '<span>Menyimpan Transaksi...</span>';

    try {
      const res = isEdit
        ? await api.updateKas(state.auth.pin, { kasId: existing.kasId, ...payload })
        : await api.createKas(state.auth.pin, payload);
      closeDynamicModal();
      await applyAdminMutationResult(
        res,
        isEdit
          ? (realisasikanRencana
              ? 'Realisasi belanja berhasil dicatat (Menunggu Audit Wali Kelas).'
              : 'Transaksi diperbarui dan diajukan ulang untuk audit.')
          : payload.isRencana
            ? 'Rencana belanja berhasil diajukan (Menunggu persetujuan Wali Kelas).'
            : jenis === 'Mutasi Kas'
              ? 'Mutasi kas antar dompet berhasil dicatat.'
              : jenis === 'Pengeluaran'
                ? 'Pengeluaran kas berhasil dicatat (Menunggu Audit Wali Kelas).'
                : 'Pemasukan lain berhasil dicatat.'
      );
    } catch (err) {
      if (err.code === 'RECEIPT_REQUIRED' || /wajib menyertakan foto/i.test(err.message || '')) {
        showToast(
          'Deployment Apps Script Anda masih versi lama yang mewajibkan foto nota. Lampirkan foto, atau pilih Deploy -> Manage deployments -> New version pada Kode.gs.',
          'error'
        );
      } else {
        showToast(err.message || 'Gagal menyimpan transaksi buku kas.', 'error');
      }
      btn.disabled = false;
      const lbl = realisasikanRencana
        ? 'Simpan Realisasi & Ajukan Audit'
        : isEdit
          ? 'Simpan & Ajukan Audit'
          : activeJenis === 'Mutasi Kas'
            ? 'Simpan Mutasi Dompet'
            : activeJenis === 'Pengeluaran'
              ? 'Simpan Pengeluaran'
              : 'Simpan Pemasukan';
      btn.innerHTML = `<i data-lucide="save" class="w-4 h-4"></i><span id="btn-submit-kas-label">${lbl}</span>`;
      refreshIcons();
    }
  });
}

function openAuditReviewModal(kas) {
  const isWaliKelas = state.auth.role === 'Wali Kelas';
  const safeUrl = sanitizeSafeUrl(kas.linkFotoNota);
  const previewSrc = safeUrl
    ? safeUrl.startsWith('data:image/')
      ? safeUrl
      : getDrivePreviewUrl(safeUrl)
    : '';

  openDynamicModal(
    `
    <div class="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
      <div>
        <div class="flex items-center gap-2">
          <span class="font-mono-num text-xs text-slate-500">${escapeHtml(kas.kasId)}</span>
          ${getStatusPillHtml(kas.statusAudit)}
        </div>
        <h3 class="text-base font-bold text-slate-900 mt-1">Inspeksi &amp; Audit Nota Pengeluaran</h3>
      </div>
      <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>

    <div class="mt-4 grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
      <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-col items-center justify-center min-h-[240px]">
        ${
          previewSrc
            ? `
          <img src="${escapeHtml(previewSrc)}" alt="Foto Nota ${escapeHtml(kas.kasId)}" class="max-h-72 w-auto rounded-lg object-contain" />
          <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[#0D6E5C] hover:underline">
            <i data-lucide="external-link" class="w-3.5 h-3.5"></i>
            <span>Buka ukuran penuh</span>
          </a>
        `
            : `<p class="text-xs text-slate-400 text-center px-4">Tidak ada pratinjau foto nota untuk transaksi ini.</p>`
        }
      </div>

      <div class="space-y-4">
        <div class="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
          <div class="flex justify-between">
            <span class="text-slate-500">Tanggal</span>
            <span class="font-mono-num font-semibold text-slate-900">${escapeHtml(formatTanggalIndo(kas.tanggal))}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-slate-500">Kategori</span>
            <span class="font-semibold text-slate-900">${escapeHtml(kas.kategori)}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-slate-500">Metode</span>
            <span>${getMethodPillHtml(kas.metode)}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-slate-500">Nominal</span>
            <span class="font-mono-num text-sm font-bold text-red-700">${escapeHtml(formatRupiah(kas.nominal))}</span>
          </div>
          <div class="pt-2 border-t border-slate-100">
            <span class="text-slate-500">Uraian:</span>
            <p class="font-medium text-slate-900 mt-0.5">${escapeHtml(kas.uraian)}</p>
          </div>
        </div>

        ${
          isWaliKelas
            ? `
          <div class="space-y-3">
            <div>
              <label for="audit-alasan-input" class="block text-xs font-semibold text-slate-700 mb-1">
                Catatan Audit (Wajib diisi jika menolak)
              </label>
              <input id="audit-alasan-input" type="text" placeholder="Contoh: Nota sesuai dan disetujui / Foto nota buram" class="input-field text-xs" />
            </div>
            <div class="grid grid-cols-2 gap-2.5">
              <button id="btn-audit-reject" type="button" class="btn-secondary !text-red-700 !border-red-200 hover:!bg-red-50">
                <i data-lucide="x-circle" class="w-4 h-4"></i>
                <span>Tolak</span>
              </button>
              <button id="btn-audit-approve" type="button" class="btn-emerald">
                <i data-lucide="check-circle-2" class="w-4 h-4"></i>
                <span>${kas.statusAudit === 'Rencana' ? 'Izinkan Rencana Belanja' : 'Setujui'}</span>
              </button>
            </div>
          </div>
        `
            : `
          <div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
            Menunggu persetujuan oleh Wali Kelas.
          </div>
        `
        }
      </div>
    </div>
  `,
    'max-w-3xl'
  );

  document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));

  const submitAudit = async (statusAudit) => {
    const alasan = String($('audit-alasan-input')?.value || '').trim();
    if (statusAudit === 'Ditolak' && !alasan) {
      showToast('Isi alasan penolakan terlebih dahulu agar Bendahara tahu apa yang harus diperbaiki.', 'error');
      $('audit-alasan-input')?.focus();
      return;
    }

    const approveBtn = $('btn-audit-approve');
    const rejectBtn = $('btn-audit-reject');
    if (approveBtn) approveBtn.disabled = true;
    if (rejectBtn) rejectBtn.disabled = true;

    try {
      const res = await api.auditKas(state.auth.pin, {
        kasId: kas.kasId,
        statusAudit,
        alasan: alasan || 'Verifikasi nota disetujui Wali Kelas'
      });
      closeDynamicModal();
      await applyAdminMutationResult(
        res,
        `Transaksi ${kas.kasId} berstatus ${statusAudit}.`
      );
    } catch (err) {
      showToast(err.message || 'Gagal menyimpan keputusan audit.', 'error');
      if (approveBtn) approveBtn.disabled = false;
      if (rejectBtn) rejectBtn.disabled = false;
    }
  };

  $('btn-audit-approve')?.addEventListener('click', () =>
    submitAudit(kas.statusAudit === 'Rencana' ? 'Rencana Disetujui' : 'Disetujui')
  );
  $('btn-audit-reject')?.addEventListener('click', () => submitAudit('Ditolak'));
}

function openReasonConfirmModal({
  title,
  message,
  confirmLabel,
  confirmClass = 'btn-primary !bg-red-700 !border-red-700 hover:!bg-red-800',
  onConfirm
}) {
  openDynamicModal(`
    <div class="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
      <h3 class="text-base font-bold text-slate-900">${escapeHtml(title)}</h3>
      <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <form id="form-reason-confirm" class="mt-4 space-y-4">
      <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(message)}</p>
      <div>
        <label class="block text-xs font-semibold text-slate-700 mb-1">Alasan (Wajib untuk Audit Log)</label>
        <input id="input-confirm-reason" type="text" placeholder="Tuliskan alasan singkat..." class="input-field" required />
      </div>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn-close-dyn btn-secondary">Batal</button>
        <button id="btn-confirm-action" type="submit" class="${escapeHtml(confirmClass)}">${escapeHtml(confirmLabel)}</button>
      </div>
    </form>
  `);

  document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
  setTimeout(() => $('input-confirm-reason')?.focus(), 50);

  $('form-reason-confirm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alasan = String($('input-confirm-reason')?.value || '').trim();
    if (!alasan) return;

    const btn = $('btn-confirm-action');
    btn.disabled = true;
    btn.textContent = 'Memproses...';
    try {
      await onConfirm(alasan);
      closeDynamicModal();
    } catch (err) {
      showToast(err.message || 'Gagal menjalankan aksi.', 'error');
      btn.disabled = false;
      btn.textContent = confirmLabel;
    }
  });
}

/* ============================================================================
 * MODAL KONEKSI GAS & PRATINJAU NOTA + LOGIN
 * ============================================================================ */

function openApiConfigModal() {
  $('input-gas-url').value = getApiUrl();
  $('api-test-status').classList.add('hidden');
  $('api-config-modal').classList.remove('hidden');
}

function closeApiConfigModal() {
  $('api-config-modal').classList.add('hidden');
}

function openReceiptModal(url, title, subtitle) {
  const safeUrl = sanitizeSafeUrl(url);
  if (!safeUrl) {
    showToast('Tautan foto nota tidak valid atau belum tersedia.', 'error');
    return;
  }
  $('receipt-modal-title').textContent = title || 'Bukti Nota Transaksi';
  $('receipt-modal-subtitle').textContent = subtitle || '-';
  $('receipt-external-link').href = safeUrl;
  $('receipt-preview-img').src = safeUrl.startsWith('data:image/')
    ? safeUrl
    : getDrivePreviewUrl(safeUrl);
  $('receipt-modal').classList.remove('hidden');
  refreshIcons();
}

function closeReceiptModal() {
  $('receipt-modal').classList.add('hidden');
  const img = $('receipt-preview-img');
  if (img) img.src = '';
}

/* ============================================================================
 * GERBANG LOGIN: MODEL ALA E-RAPORT (AKUN, SEKOLAH, SEMESTER, TAHUN AJARAN)
 * ============================================================================ */

const CUSTOM_SCHOOL_VALUE = '__CUSTOM__';

function renderLoginOptions() {
  const prefs = readLoginPrefs();

  const roleSelect = $('input-login-role');
  const validRole = ['Bendahara', 'Bendahara 2', 'Wali Kelas'].includes(prefs.role)
    ? prefs.role
    : 'Bendahara';
  setSelectedLoginRole(validRole);
  if (roleSelect) roleSelect.value = validRole;

  const select = $('input-login-sekolah');
  if (select) {
    const schools = Array.from(new Set([...SCHOOL_OPTIONS, ...prefs.customSchools]));
    select.innerHTML =
      schools
        .map(
          (s) =>
            `<option value="${escapeHtml(s)}" ${s === prefs.sekolah ? 'selected' : ''}>${escapeHtml(s)}</option>`
        )
        .join('') + `<option value="${CUSTOM_SCHOOL_VALUE}">Sekolah lain (ketik manual)...</option>`;
    state.loginSekolah = schools.includes(prefs.sekolah) ? prefs.sekolah : schools[0];
    select.value = state.loginSekolah;
  }

  state.loginSemester = SEMESTER_OPTIONS.includes(prefs.semester) ? prefs.semester : 'Ganjil';
  setLoginSemester(state.loginSemester);

  const yearSelect = $('input-login-tahun-ajaran');
  const years = Array.from(new Set([...YEAR_OPTIONS, prefs.tahunAjaran].filter(Boolean)));
  if (yearSelect) {
    yearSelect.innerHTML = years
      .map(
        (y) =>
          `<option value="${escapeHtml(y)}" ${y === prefs.tahunAjaran ? 'selected' : ''}>${escapeHtml(y)}</option>`
      )
      .join('');
    state.loginTahunAjaran = years.includes(prefs.tahunAjaran) ? prefs.tahunAjaran : YEAR_OPTIONS[2];
    yearSelect.value = state.loginTahunAjaran;
  }
}

function setLoginSemester(semester) {
  state.loginSemester = semester === 'Genap' ? 'Genap' : 'Ganjil';
  const semSelect = $('input-login-semester');
  if (semSelect && semSelect.value !== state.loginSemester) {
    semSelect.value = state.loginSemester;
  }
}

function setLoginTahunAjaran(tahunAjaran) {
  state.loginTahunAjaran = String(tahunAjaran || YEAR_OPTIONS[2]).trim();
  const yrSelect = $('input-login-tahun-ajaran');
  if (yrSelect && yrSelect.value !== state.loginTahunAjaran) {
    yrSelect.value = state.loginTahunAjaran;
  }
}

function getSelectedLoginSchool() {
  const select = $('input-login-sekolah');
  if (!select) return state.loginSekolah || '';
  if (select.value === CUSTOM_SCHOOL_VALUE) {
    return String($('input-login-sekolah-custom')?.value || '').trim();
  }
  return String(select.value || '').trim();
}

function persistLoginPrefs(sekolah) {
  const prefs = readLoginPrefs();
  const customSchools = new Set(prefs.customSchools);
  if (sekolah && !SCHOOL_OPTIONS.includes(sekolah)) customSchools.add(sekolah);
  writeLoginPrefs({
    role: state.selectedLoginRole,
    sekolah,
    semester: state.loginSemester,
    tahunAjaran: state.loginTahunAjaran,
    customSchools: Array.from(customSchools).slice(0, 8)
  });
}

function openPanduanAplikasiModal() {
  openDynamicModal(
    `
    <div class="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
      <div>
        <span class="status-pill badge-nontunai mb-1">Panduan Cepat</span>
        <h3 class="text-base font-bold text-slate-900">Panduan Penggunaan E-KasKelas</h3>
      </div>
      <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <div class="mt-4 space-y-3 text-xs text-slate-700 leading-relaxed">
      <div class="rounded-lg bg-slate-50 border border-slate-200 p-3">
        <p class="font-bold text-slate-900">1. Pembagian Akun Pengurus</p>
        <p class="mt-1"><strong>Bendahara Kelas / Bendahara 2:</strong> Mencatat setoran iuran (termasuk menu <em>Centang Kas Mingguan</em>), pemasukan lain, mutasi Tunai/QRIS, rencana belanja, dan pengeluaran dengan bukti nota.</p>
        <p class="mt-1"><strong>Wali Kelas (Auditor):</strong> Memeriksa nota pengeluaran, menyetujui/menolak belanja, mengelola data siswa &amp; arsip terhapus, mengunci periode buku, dan menutup buku semester.</p>
      </div>
      <div class="rounded-lg bg-slate-50 border border-slate-200 p-3">
        <p class="font-bold text-slate-900">2. Cara Membuka Aplikasi yang Benar</p>
        <p class="mt-1">Jalankan melalui <strong>GitHub Pages (https://...)</strong> atau <strong>server HTTP lokal</strong> (bukan klik dua kali via <code class="font-mono-num">file://</code>) agar modul JavaScript dan penyimpanan offline berjalan penuh.</p>
      </div>
      <div class="rounded-lg bg-slate-50 border border-slate-200 p-3">
        <p class="font-bold text-slate-900">3. Koneksi Google Sheets</p>
        <p class="mt-1">Gunakan tombol <strong>Pengaturan Server Sheets</strong> di kanan atas untuk menempel URL Web App <code class="font-mono-num">/exec</code> hasil deploy Apps Script, atau gunakan Mode Demo Lokal untuk pratinjau.</p>
      </div>
      <div class="pt-1 flex justify-end">
        <button type="button" class="btn-close-dyn btn-primary !text-xs">Mengerti &amp; Tutup</button>
      </div>
    </div>
  `,
    'max-w-lg'
  );
  document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
  refreshIcons();
}

function openResetPasswordModal() {
  const defaultRole = state.selectedLoginRole === 'Wali Kelas' ? 'Wali Kelas' : 'Bendahara';
  openDynamicModal(
    `
    <div class="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
      <div>
        <span class="status-pill badge-kurang mb-1">Pemulihan Akses</span>
        <h3 class="text-base font-bold text-slate-900">Reset Password Pengurus</h3>
      </div>
      <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
    </div>
    <div class="mt-4 space-y-4 text-xs text-slate-700">
      <div>
        <label for="reset-role-select" class="block font-semibold text-slate-700 mb-1">Akun yang Lupa Password</label>
        <select id="reset-role-select" class="input-field font-medium">
          <option value="Bendahara" ${defaultRole !== 'Wali Kelas' ? 'selected' : ''}>Bendahara Kelas / Bendahara 2</option>
          <option value="Wali Kelas" ${defaultRole === 'Wali Kelas' ? 'selected' : ''}>Wali Kelas</option>
        </select>
      </div>

      <div id="reset-info-bendahara" class="${defaultRole === 'Wali Kelas' ? 'hidden' : ''} rounded-xl bg-slate-50 border border-slate-200 p-3.5 leading-relaxed">
        <p class="font-semibold text-slate-900">Prosedur Reset Password Bendahara</p>
        <p class="mt-1">Demi keamanan, Bendahara tidak dapat mereset sandi sendiri tanpa persetujuan Wali Kelas. Silakan hubungi <strong>Wali Kelas</strong> Anda agar masuk ke akun Wali Kelas, lalu buka <strong>Pengaturan Akun &rarr; Manajemen Keamanan Akun</strong> untuk menetapkan password Bendahara baru.</p>
      </div>

      <div id="reset-wali-section" class="${defaultRole === 'Wali Kelas' ? '' : 'hidden'} space-y-3">
        <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-emerald-950 leading-relaxed">
          Jika email pemulihan Wali Kelas sudah diisi di Pengaturan, sistem dapat mengirim <strong>kode OTP 6 digit</strong> ke email Wali Kelas terdaftar. Jika belum diisi, ubah baris <code class="font-mono-num">pin_wali_kelas</code> langsung di tab <code class="font-mono-num">Config_Pengaturan</code> pada Google Sheets.
        </div>
        <button id="btn-request-otp-wali" type="button" class="btn-primary w-full !text-xs">
          <i data-lucide="mail" class="w-4 h-4"></i>
          <span>Kirim Kode OTP Reset ke Email Wali Kelas</span>
        </button>
        <div id="reset-otp-status" class="hidden rounded-lg border px-3 py-2.5 text-xs"></div>

        <form id="form-confirm-otp-reset" class="hidden space-y-3 pt-2 border-t border-slate-200">
          <div>
            <label for="reset-otp-input" class="block font-semibold text-slate-700 mb-1">Kode OTP 6 Digit</label>
            <input id="reset-otp-input" type="text" inputmode="numeric" maxlength="8" placeholder="Contoh: 482910" class="input-field font-mono-num" required />
          </div>
          <div>
            <label for="reset-new-pin-input" class="block font-semibold text-slate-700 mb-1">Password Baru Wali Kelas (min. 4 karakter)</label>
            <input id="reset-new-pin-input" type="password" minlength="4" placeholder="Ketik password baru..." class="input-field font-mono-num" required />
          </div>
          <button id="btn-confirm-otp-reset" type="submit" class="btn-emerald w-full !text-xs">Simpan Password Baru</button>
        </form>
      </div>
    </div>
  `,
    'max-w-md'
  );

  document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
  refreshIcons();

  $('reset-role-select')?.addEventListener('change', (e) => {
    const isWali = e.target.value === 'Wali Kelas';
    $('reset-info-bendahara')?.classList.toggle('hidden', isWali);
    $('reset-wali-section')?.classList.toggle('hidden', !isWali);
  });

  $('btn-request-otp-wali')?.addEventListener('click', async () => {
    const btn = $('btn-request-otp-wali');
    const box = $('reset-otp-status');
    btn.disabled = true;
    btn.textContent = 'Memeriksa email pemulihan...';
    box.className = 'rounded-lg border px-3 py-2.5 text-xs bg-slate-50 border-slate-200 text-slate-700';
    box.classList.remove('hidden');
    try {
      const res = await api.requestPasswordReset({ role: 'Wali Kelas' });
      if (res.sent) {
        box.className = 'rounded-lg border px-3 py-2.5 text-xs bg-emerald-50 border-emerald-200 text-emerald-900';
        box.textContent = res.message || `Kode OTP dikirim ke ${res.emailMasked || 'email terdaftar'}.`;
        $('form-confirm-otp-reset')?.classList.remove('hidden');
      } else {
        box.className = 'rounded-lg border px-3 py-2.5 text-xs bg-amber-50 border-amber-200 text-amber-950';
        box.textContent = res.message || 'Ganti password langsung dari sheet Config_Pengaturan.';
      }
    } catch (err) {
      box.className = 'rounded-lg border px-3 py-2.5 text-xs bg-red-50 border-red-200 text-red-800';
      box.textContent = err.message || 'Gagal memproses reset password.';
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="mail" class="w-4 h-4"></i><span>Kirim Kode OTP Reset ke Email Wali Kelas</span>';
      refreshIcons();
    }
  });

  $('form-confirm-otp-reset')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const otp = String($('reset-otp-input')?.value || '').trim();
    const newPin = String($('reset-new-pin-input')?.value || '').trim();
    const btn = $('btn-confirm-otp-reset');
    btn.disabled = true;
    btn.textContent = 'Memverifikasi OTP...';
    try {
      const res = await api.confirmPasswordReset({ otp, newPin });
      closeDynamicModal();
      showToast(res.message || 'Password Wali Kelas diperbarui.', 'success');
      setSelectedLoginRole('Wali Kelas');
      $('input-login-pin')?.focus();
    } catch (err) {
      showToast(err.message || 'OTP tidak valid.', 'error');
      btn.disabled = false;
      btn.textContent = 'Simpan Password Baru';
    }
  });
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const pin = String($('input-login-pin')?.value || '').trim();
  const errorBox = $('login-error-box');
  const btn = $('btn-submit-login');

  const roleChoice = $('input-login-role')?.value || state.selectedLoginRole || 'Bendahara';
  setSelectedLoginRole(roleChoice);
  const expectedRole = roleChoice === 'Wali Kelas' ? 'Wali Kelas' : 'Bendahara';
  const expectedSubRole = roleChoice === 'Bendahara 2' ? 'Bendahara 2' : '';

  const sekolah = getSelectedLoginSchool();
  const semesterVal = $('input-login-semester')?.value || state.loginSemester || 'Ganjil';
  setLoginSemester(semesterVal);
  const tahunVal = $('input-login-tahun-ajaran')?.value || state.loginTahunAjaran || YEAR_OPTIONS[2];
  setLoginTahunAjaran(tahunVal);

  errorBox.classList.add('hidden');
  if (!sekolah) {
    errorBox.textContent = 'Pilih atau ketik nama sekolah terlebih dahulu.';
    errorBox.classList.remove('hidden');
    return;
  }
  if (!pin) {
    errorBox.textContent = `Masukkan password ${roleChoice === 'Wali Kelas' ? 'Wali Kelas' : roleChoice} terlebih dahulu.`;
    errorBox.classList.remove('hidden');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = `<span>Memverifikasi Akun ${escapeHtml(roleChoice)}...</span>`;

  try {
    const res = await api.login(pin, expectedRole, {
      expectedSubRole,
      namaSekolah: sekolah,
      semester: state.loginSemester,
      tahunAjaran: state.loginTahunAjaran
    });
    persistLoginPrefs(sekolah);
    saveSession(pin, res.role, res.actorLabel);
    try {
      sessionStorage.setItem(STORAGE_KEYS.SESSION_TOKEN, res.sessionToken || '');
    } catch (storageErr) {
      // Abaikan error storage
    }
    state.adminData = res.adminData;
    state.periodWarning = res.periodWarning || '';
    writeAdminCache(res.adminData);
    state.view = 'admin';
    state.adminTab = 'dashboard';
    $('input-login-pin').value = '';
    renderActiveView();
    showToast(`Selamat bertugas, ${res.actorLabel}.`, 'success');
    syncOfflineQueue(true);
  } catch (err) {
    errorBox.textContent = err.message || 'Password / PIN tidak valid.';
    errorBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    const submitLabel =
      state.selectedLoginRole === 'Wali Kelas'
        ? 'Masuk sebagai Wali Kelas'
        : state.selectedLoginRole === 'Bendahara 2'
          ? 'Masuk sebagai Bendahara 2'
          : 'Masuk';
    btn.innerHTML = `<i data-lucide="lock" class="w-4 h-4"></i><span id="btn-submit-login-text">${submitLabel}</span>`;
    refreshIcons();
  }
}

function bindEvents() {
  $('form-login-pin')?.addEventListener('submit', handleLoginSubmit);

  $('input-login-role')?.addEventListener('change', (e) => {
    setSelectedLoginRole(e.target.value);
    $('input-login-pin')?.focus();
  });

  $('btn-toggle-pin-visibility')?.addEventListener('click', () => {
    const input = $('input-login-pin');
    const toggleBtn = $('btn-toggle-pin-visibility');
    if (!input) return;
    const toText = input.type === 'password';
    input.type = toText ? 'text' : 'password';
    if (toggleBtn) {
      toggleBtn.innerHTML = `<i data-lucide="${toText ? 'eye-off' : 'eye'}" class="w-4 h-4"></i>`;
      refreshIcons();
    }
  });

  $('btn-login-panduan')?.addEventListener('click', openPanduanAplikasiModal);
  $('btn-login-reset-pw')?.addEventListener('click', openResetPasswordModal);
  $('btn-lupa-password')?.addEventListener('click', openResetPasswordModal);
  $('btn-login-nav-masuk')?.addEventListener('click', () => {
    $('input-login-pin')?.focus();
  });

  document.querySelectorAll('.btn-demo-pin').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.demoRole) {
        setSelectedLoginRole(btn.dataset.demoRole);
      }
      const input = $('input-login-pin');
      if (input) input.value = btn.dataset.demoPin || '';
      $('form-login-pin')?.dispatchEvent(new Event('submit', { cancelable: true }));
    });
  });

  $('btn-sidebar-profile-shortcut')?.addEventListener('click', () => {
    state.adminTab = 'pengaturan';
    renderAdminWorkspace();
  });

  $('input-login-sekolah')?.addEventListener('change', (e) => {
    const isCustom = e.target.value === CUSTOM_SCHOOL_VALUE;
    $('input-login-sekolah-custom')?.classList.toggle('hidden', !isCustom);
    if (isCustom) $('input-login-sekolah-custom')?.focus();
  });

  $('input-login-semester')?.addEventListener('change', (e) => {
    setLoginSemester(e.target.value);
  });

  $('input-login-tahun-ajaran')?.addEventListener('change', (e) => {
    setLoginTahunAjaran(e.target.value);
  });

  $('btn-offline-queue')?.addEventListener('click', () => syncOfflineQueue(false));
  window.addEventListener('online', () => {
    showToast('Koneksi kembali. Mengirim transaksi yang tersimpan offline...', 'info');
    syncOfflineQueue(true);
  });
  window.addEventListener('offline', () => {
    showToast('Anda sedang offline. Setoran iuran akan disimpan di perangkat dan dikirim otomatis saat online.', 'info');
  });

  $('btn-login-to-api-config')?.addEventListener('click', openApiConfigModal);

  const handleLogout = () => {
    clearSession();
    renderActiveView();
    showToast('Anda telah keluar dari sesi pengurus.', 'info');
  };

  $('btn-logout-sidebar')?.addEventListener('click', handleLogout);
  $('btn-logout-mobile')?.addEventListener('click', handleLogout);

  $('btn-topbar-sync')?.addEventListener('click', async () => {
    if (!state.auth.pin) return;
    const btn = $('btn-topbar-sync');
    btn.disabled = true;
    try {
      state.adminData = await api.getAdminData(state.auth.pin);
      writeAdminCache(state.adminData);
      renderAdminWorkspace();
      showToast('Data berhasil disinkronkan dari server.', 'success');
    } catch (err) {
      showToast(err.message || 'Gagal menyinkronkan data.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  ['admin-sidebar-nav', 'admin-mobile-nav'].forEach((navId) => {
    $(navId)?.addEventListener('click', (e) => {
      const btn = e.target.closest('.admin-tab-btn');
      if (!btn) return;
      state.adminTab = btn.dataset.tab || 'dashboard';
      renderAdminWorkspace();
    });
  });

  document.querySelectorAll('.btn-open-api-config-trigger').forEach((el) => {
    el.addEventListener('click', openApiConfigModal);
  });
  $('btn-close-api-config')?.addEventListener('click', closeApiConfigModal);

  $('btn-test-gas-url')?.addEventListener('click', async () => {
    const url = String($('input-gas-url').value || '').trim();
    const statusBox = $('api-test-status');
    statusBox.classList.remove(
      'hidden',
      'bg-emerald-50',
      'text-emerald-800',
      'border-emerald-200',
      'bg-red-50',
      'text-red-800',
      'border-red-200'
    );
    if (!url) {
      statusBox.textContent = 'Masukkan URL /exec terlebih dahulu atau klik "Pakai Mode Demo Lokal".';
      statusBox.classList.add('bg-red-50', 'text-red-800', 'border-red-200');
      return;
    }
    statusBox.textContent = 'Menguji koneksi ke Google Apps Script...';
    statusBox.classList.add('bg-slate-50', 'text-slate-700', 'border-slate-200');
    try {
      const ping = await api.ping(url);
      statusBox.textContent = `Koneksi berhasil (${ping.app || 'E-KasKelas'} • mode: ${ping.mode || 'ready'}).`;
      statusBox.classList.remove('bg-slate-50', 'text-slate-700', 'border-slate-200');
      statusBox.classList.add('bg-emerald-50', 'text-emerald-800', 'border-emerald-200');
    } catch (err) {
      statusBox.textContent = err.message || 'Gagal terhubung ke URL tersebut.';
      statusBox.classList.remove('bg-slate-50', 'text-slate-700', 'border-slate-200');
      statusBox.classList.add('bg-red-50', 'text-red-800', 'border-red-200');
    }
  });

  $('form-api-config')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = String($('input-gas-url').value || '').trim();
    setApiUrl(url);
    clearSession();
    closeApiConfigModal();
    renderActiveView();
    showToast(url ? 'URL Google Apps Script disimpan. Silakan masuk dengan PIN.' : 'Mode Demo Lokal diaktifkan.', 'success');
  });

  $('btn-reset-demo-mode')?.addEventListener('click', () => {
    clearApiUrl();
    clearSession();
    closeApiConfigModal();
    renderActiveView();
    showToast('Beralih ke Mode Demo Lokal.', 'info');
  });

  $('btn-close-receipt')?.addEventListener('click', closeReceiptModal);
  $('receipt-modal')?.addEventListener('click', (e) => {
    if (e.target === $('receipt-modal')) closeReceiptModal();
  });
  $('api-config-modal')?.addEventListener('click', (e) => {
    if (e.target === $('api-config-modal')) closeApiConfigModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeApiConfigModal();
      closeReceiptModal();
      closeDynamicModal();
      closeDrawer();
    }
  });
}

async function init() {
  bindEvents();
  renderLoginOptions();
  updateConnectionBadge();
  refreshIcons();

  if ('serviceWorker' in navigator && /^https?:$/.test(window.location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => undefined);
  }

  await restoreSessionIfAny();
  renderActiveView();
  syncOfflineQueue(true);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
