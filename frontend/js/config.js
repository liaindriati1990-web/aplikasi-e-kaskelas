/**
 * ============================================================================
 * E-KAS KELAS — KONFIGURASI FRONTEND (JENJANG SMA/SMK • MODE PRIVAT)
 * ============================================================================
 */

export const APP_CONFIG = {
  APP_NAME: 'E-KasKelas',
  VERSION: '2.0.0',
  /**
   * Tempelkan URL Web App Google Apps Script (/exec) setelah deploy Kode.gs.
   * Jika dibiarkan kosong, aplikasi otomatis berjalan dalam Mode Demo Lokal
   * dan URL tetap dapat dihubungkan lewat tombol Koneksi Database di layar masuk.
   */
  GAS_WEB_APP_URL: 'https://script.google.com/macros/s/AKfycbxwP9kKpeBYmMT1sBtLtury1KTSgv_9YOQ5pH8-yYjDVKZytkPZqbGZSSoN8oqlax21/exec',
  REQUEST_TIMEOUT_MS: 45000,
  IMAGE_MAX_WIDTH: 1280,
  IMAGE_QUALITY: 0.78
};

export const STORAGE_KEYS = {
  API_URL: 'ekaskelas_gas_url_v2',
  SESSION_PIN: 'ekaskelas_session_pin_v2',
  SESSION_ROLE: 'ekaskelas_session_role_v2',
  SESSION_ACTOR: 'ekaskelas_session_actor_v2',
  SESSION_TOKEN: 'ekaskelas_session_token_v2',
  OFFLINE_QUEUE: 'ekaskelas_offline_queue_v1'
};

export const KAS_CATEGORIES = {
  Pengeluaran: [
    'Kebersihan',
    'Perlengkapan Kelas',
    'Fotokopi & ATK',
    'Kegiatan & Acara',
    'Sosial & Jenguk',
    'Konsumsi',
    'Lain-lain'
  ],
  'Pemasukan Lain': [
    'Sumbangan / Donasi',
    'Hasil Usaha Kelas',
    'Denda Keterlambatan',
    'Lain-lain'
  ],
  'Mutasi Kas': ['Tarik Tunai dari Rekening/QRIS', 'Setor Tunai ke Rekening/QRIS']
};

/** Pilihan nama sekolah, semester, & tahun ajaran di gerbang login. */
export const SCHOOL_OPTIONS = ['SMAN 20 Tebo'];
export const SEMESTER_OPTIONS = ['Ganjil', 'Genap'];
export const YEAR_OPTIONS = ['2024/2025', '2025/2026', '2026/2027', '2027/2028', '2028/2029'];
export const LOGIN_PREF_KEY = 'ekaskelas_login_pref_v1';

export function readLoginPrefs() {
  try {
    const raw = localStorage.getItem(LOGIN_PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        role: ['Bendahara', 'Bendahara 2', 'Wali Kelas'].includes(p.role) ? p.role : 'Bendahara',
        sekolah: String(p.sekolah || SCHOOL_OPTIONS[0]),
        semester: SEMESTER_OPTIONS.includes(p.semester) ? p.semester : 'Ganjil',
        tahunAjaran: String(p.tahunAjaran || YEAR_OPTIONS[2]),
        customSchools: Array.isArray(p.customSchools) ? p.customSchools : []
      };
    }
  } catch (err) {
    // Abaikan jika storage diblokir
  }
  return {
    role: 'Bendahara',
    sekolah: SCHOOL_OPTIONS[0],
    semester: 'Ganjil',
    tahunAjaran: YEAR_OPTIONS[2],
    customSchools: []
  };
}

export function writeLoginPrefs(prefs) {
  try {
    localStorage.setItem(LOGIN_PREF_KEY, JSON.stringify(prefs));
  } catch (err) {
    // Abaikan jika storage diblokir
  }
}

export const QUICK_AMOUNTS = [5000, 10000, 20000, 40000];

export const STATUS_META = {
  Lunas: {
    label: 'Lunas',
    badgeClass: 'badge-lunas'
  },
  Kurang: {
    label: 'Kurang',
    badgeClass: 'badge-kurang'
  },
  Menunggak: {
    label: 'Menunggak',
    badgeClass: 'badge-menunggak'
  },
  Dispensasi: {
    label: 'Dispensasi',
    badgeClass: 'badge-netral'
  },
  Pindah: {
    label: 'Pindah',
    badgeClass: 'badge-netral'
  },
  Pending: {
    label: 'Pending Audit',
    badgeClass: 'badge-pending'
  },
  Disetujui: {
    label: 'Disetujui',
    badgeClass: 'badge-disetujui'
  },
  Rencana: {
    label: 'Rencana (Menunggu Izin)',
    badgeClass: 'badge-nontunai'
  },
  'Rencana Disetujui': {
    label: 'Rencana Diizinkan',
    badgeClass: 'badge-disetujui'
  },
  Ditolak: {
    label: 'Ditolak',
    badgeClass: 'badge-ditolak'
  }
};

export const DEFAULT_CONFIG_FALLBACK = {
  nama_sekolah: 'SMAN 20 Tebo',
  nama_kelas: 'XI IPA 2',
  tahun_ajaran: '2026/2027',
  semester: 'Ganjil',
  kota_surat: 'Tebo',
  wali_kelas: 'Drs. Hendra Wijaya, M.Pd.',
  nip_wali_kelas: '19780412 200501 1 008',
  wa_wali_kelas: '',
  email_wali_kelas: '',
  bendahara: 'Nadia Kusuma',
  nis_bendahara: '242510042',
  wa_bendahara: '',
  bendahara_2: '',
  nis_bendahara_2: '',
  wa_bendahara_2: '',
  info_rekening: '',
  tarif_mingguan: '5000',
  minggu_aktif: '8',
  saldo_awal_tunai: '150000',
  saldo_awal_nontunai: '100000',
  kunci_parameter_kas: 'TIDAK',
  tanggal_kunci_buku: '',
  nota_drive_publik: 'LINK',
  riwayat_tarif_json: '',
  program_patungan_json: '',
  riwayat_opname_json: ''
};

export function getApiUrl() {
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.API_URL);
    if (saved === '__DEMO__') return '';
    if (saved && saved.trim()) {
      return saved.trim();
    }
  } catch (err) {
    // Abaikan jika storage diblokir
  }
  return String(APP_CONFIG.GAS_WEB_APP_URL || '').trim();
}

export function setApiUrl(url) {
  const clean = String(url || '').trim();
  try {
    if (clean) {
      localStorage.setItem(STORAGE_KEYS.API_URL, clean);
    } else {
      localStorage.removeItem(STORAGE_KEYS.API_URL);
    }
  } catch (err) {
    // Abaikan jika storage diblokir
  }
  return clean;
}

export function clearApiUrl() {
  return setApiUrl('__DEMO__');
}

export function isDemoMode() {
  return !getApiUrl();
}
