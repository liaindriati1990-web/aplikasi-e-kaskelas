/**
 * ============================================================================
 * E-KAS KELAS — DEMO ENGINE (SANDBOX LOKAL, MENIRU PERILAKU Kode.gs)
 * ============================================================================
 * Dipakai saat URL Google Apps Script belum diisi. Aturan bisnisnya dibuat
 * sama dengan backend: kontrol peran, kunci audit, kunci periode, saldo dompet
 * tidak boleh minus, mutasi antar-dompet, rencana belanja, centang massal, dll.
 */

import { APP_CONFIG } from './config.js';
import {
  calculateStudentDues,
  parseTariffHistory,
  todayIsoDate
} from './calculator.js';
import { ApiError } from './api-error.js';

const DEMO_STORAGE_KEY = 'ekaskelas_demo_db_v3';
let memoryDemoDb = null;
let authFails = 0;
let authLockUntil = 0;

function createInitialDemoDb() {
  const now = '2026-12-14T08:00:00+07:00';
  return {
    config: {
      nama_sekolah: 'SMAN 20 Tebo',
      nama_kelas: 'XI IPA 2',
      tahun_ajaran: '2026/2027',
      semester: 'Ganjil',
      kota_surat: 'Tebo',
      wali_kelas: 'Drs. Hendra Wijaya, M.Pd.',
      nip_wali_kelas: '19780412 200501 1 008',
      wa_wali_kelas: '081298765432',
      email_wali_kelas: '',
      bendahara: 'Nadia Kusuma',
      nis_bendahara: '242510042',
      wa_bendahara: '081234567800',
      bendahara_2: '',
      nis_bendahara_2: '',
      wa_bendahara_2: '',
      info_rekening: 'QRIS Kelas XI IPA 2 / BRI 7410-2299-11 a.n. Nadia Kusuma',
      tarif_mingguan: '5000',
      minggu_aktif: '8',
      saldo_awal_tunai: '150000',
      saldo_awal_nontunai: '100000',
      pin_bendahara: '123456',
      pin_bendahara_2: '',
      pin_wali_kelas: '654321',
      drive_folder_id_nota: '',
      kunci_parameter_kas: 'TIDAK',
      tanggal_kunci_buku: '',
      nota_drive_publik: 'LINK',
      riwayat_tarif_json: '',
      program_patungan_json: '',
      riwayat_opname_json: ''
    },
    students: [
      { studentId: 'SIS-001', nisn: '0084512001', namaLengkap: 'Ahmad Fauzan Pratama', gender: 'L', noWa: '081234567801', status: 'Aktif', mingguMulai: 1, tglNonaktif: '', deletedAt: '' },
      { studentId: 'SIS-002', nisn: '0084512002', namaLengkap: 'Aulia Rahmawati', gender: 'P', noWa: '081234567802', status: 'Aktif', mingguMulai: 1, tglNonaktif: '', deletedAt: '' },
      { studentId: 'SIS-003', nisn: '0084512003', namaLengkap: 'Bagas Dwi Saputra', gender: 'L', noWa: '081234567803', status: 'Aktif', mingguMulai: 1, tglNonaktif: '', deletedAt: '' },
      { studentId: 'SIS-004', nisn: '0084512004', namaLengkap: 'Citra Kirana Dewi', gender: 'P', noWa: '081234567804', status: 'Aktif', mingguMulai: 1, tglNonaktif: '', deletedAt: '' },
      { studentId: 'SIS-005', nisn: '0084512005', namaLengkap: 'Dimas Anggara Putra', gender: 'L', noWa: '081234567805', status: 'Aktif', mingguMulai: 1, tglNonaktif: '', deletedAt: '' },
      { studentId: 'SIS-006', nisn: '0084512006', namaLengkap: 'Elisa Putri Maharani', gender: 'P', noWa: '081234567806', status: 'Dispensasi', mingguMulai: 1, tglNonaktif: '2026-08-01', deletedAt: '' },
      { studentId: 'SIS-007', nisn: '0084512007', namaLengkap: 'Farhan Ramadhan', gender: 'L', noWa: '081234567807', status: 'Aktif', mingguMulai: 6, tglNonaktif: '', deletedAt: '' },
      { studentId: 'SIS-008', nisn: '0084512008', namaLengkap: 'Gita Permata Sari', gender: 'P', noWa: '081234567808', status: 'Aktif', mingguMulai: 1, tglNonaktif: '', deletedAt: '' },
      { studentId: 'SIS-009', nisn: '0084512009', namaLengkap: 'Hafiz Maulana', gender: 'L', noWa: '081234567809', status: 'Pindah', mingguMulai: 1, tglNonaktif: '2026-09-15', deletedAt: '' },
      { studentId: 'SIS-010', nisn: '0084512010', namaLengkap: 'Intan Nuraini', gender: 'P', noWa: '081234567810', status: 'Aktif', mingguMulai: 1, tglNonaktif: '', deletedAt: '' }
    ],
    iuran: [
      { trxId: 'TRX-00001', tanggal: '2026-10-19', studentId: 'SIS-001', nominalBayar: 40000, metode: 'Transfer-QRIS', keterangan: 'Pelunasan 8 minggu', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-10-19T09:15:00+07:00' },
      { trxId: 'TRX-00002', tanggal: '2026-10-20', studentId: 'SIS-002', nominalBayar: 40000, metode: 'Tunai', keterangan: 'Bayar penuh 8 minggu', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-10-20T10:05:00+07:00' },
      { trxId: 'TRX-00003', tanggal: '2026-10-21', studentId: 'SIS-003', nominalBayar: 20000, metode: 'Tunai', keterangan: 'Iuran minggu 1-4', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-10-21T07:40:00+07:00' },
      { trxId: 'TRX-00004', tanggal: '2026-11-02', studentId: 'SIS-003', nominalBayar: 17000, metode: 'Tunai', keterangan: 'Cicilan minggu 5-8', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-11-02T12:20:00+07:00' },
      { trxId: 'TRX-00005', tanggal: '2026-11-05', studentId: 'SIS-004', nominalBayar: 25000, metode: 'Transfer-QRIS', keterangan: 'Iuran 5 minggu', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-11-05T14:10:00+07:00' },
      { trxId: 'TRX-00006', tanggal: '2026-11-10', studentId: 'SIS-005', nominalBayar: 10000, metode: 'Tunai', keterangan: 'Iuran 2 minggu awal', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-11-10T09:00:00+07:00' },
      { trxId: 'TRX-00007', tanggal: '2026-11-18', studentId: 'SIS-007', nominalBayar: 15000, metode: 'Transfer-QRIS', keterangan: 'Siswa masuk minggu ke-6 (lunas 3 minggu)', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-11-18T11:30:00+07:00' },
      { trxId: 'TRX-00008', tanggal: '2026-11-25', studentId: 'SIS-008', nominalBayar: 35000, metode: 'Tunai', keterangan: 'Iuran 7 minggu', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-11-25T10:15:00+07:00' },
      { trxId: 'TRX-00009', tanggal: '2026-12-01', studentId: 'SIS-009', nominalBayar: 10000, metode: 'Tunai', keterangan: 'Iuran sebelum pindah', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-12-01T08:45:00+07:00' },
      { trxId: 'TRX-00010', tanggal: '2026-12-03', studentId: 'SIS-010', nominalBayar: 38000, metode: 'Transfer-QRIS', keterangan: 'Cicilan menuju minggu 8', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-12-03T15:25:00+07:00' }
    ],
    kas: [
      { kasId: 'KAS-00001', tanggal: '2026-10-25', jenis: 'Pengeluaran', kategori: 'Kebersihan', uraian: 'Pembelian sapu, pel, dan tempat sampah kelas', nominal: 68000, metode: 'Tunai', linkFotoNota: '', statusAudit: 'Disetujui', catatanAudit: 'Nota sesuai dan disetujui', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-10-25T13:00:00+07:00' },
      { kasId: 'KAS-00002', tanggal: '2026-11-12', jenis: 'Pengeluaran', kategori: 'Perlengkapan Kelas', uraian: 'Spidol papan tulis 1 box & penghapus magnetik', nominal: 45000, metode: 'Transfer-QRIS', linkFotoNota: '', statusAudit: 'Disetujui', catatanAudit: 'Bukti transfer sesuai', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-11-12T14:20:00+07:00' },
      { kasId: 'KAS-00003', tanggal: '2026-11-28', jenis: 'Pemasukan Lain', kategori: 'Sumbangan / Donasi', uraian: 'Kontribusi kegiatan classmeeting semester ganjil', nominal: 75000, metode: 'Transfer-QRIS', linkFotoNota: '', statusAudit: 'Disetujui', catatanAudit: '-', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-11-28T09:50:00+07:00' },
      { kasId: 'KAS-00004', tanggal: '2026-12-10', jenis: 'Pengeluaran', kategori: 'Fotokopi & ATK', uraian: 'Fotokopi modul latihan ujian akhir semester', nominal: 32000, metode: 'Tunai', linkFotoNota: '', statusAudit: 'Pending', catatanAudit: '', dicatatOleh: 'Bendahara (Nadia Kusuma)', createdAt: '2026-12-10T11:10:00+07:00' }
    ],
    auditLogs: [
      { logId: 'LOG-00001', timestamp: now, aktor: 'Sistem', aksi: 'SEED_DEMO', targetTabel: 'Master_Siswa', dataLama: '-', dataBaru: '{"students":10}', alasan: 'Inisialisasi mode pratinjau lokal SMAN 20 Tebo' }
    ],
    archives: []
  };
}

function saveDemoDb(db) {
  memoryDemoDb = db;
  try {
    sessionStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(db));
  } catch (err) {
    // Abaikan jika sessionStorage penuh
  }
}

function loadDemoDb() {
  if (memoryDemoDb) return memoryDemoDb;
  try {
    const raw = sessionStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      memoryDemoDb = JSON.parse(raw);
      return memoryDemoDb;
    }
  } catch (err) {
    // Abaikan error storage
  }
  memoryDemoDb = createInitialDemoDb();
  saveDemoDb(memoryDemoDb);
  return memoryDemoDb;
}

export function resetDemoDatabase() {
  memoryDemoDb = createInitialDemoDb();
  saveDemoDb(memoryDemoDb);
}

/* ============================================================================
 * AGREGASI KEUANGAN (MIRROR computeSummaryAndStudents_ DI Kode.gs)
 * ============================================================================ */

function computeDemoAggregates(db) {
  const cfg = db.config;
  const tarif = Math.max(0, Number(cfg.tarif_mingguan) || 0);
  const mingguAktif = Math.max(0, Number(cfg.minggu_aktif) || 0);
  const saldoAwalTunai = Math.max(0, Number(cfg.saldo_awal_tunai) || 0);
  const saldoAwalNonTunai = Math.max(0, Number(cfg.saldo_awal_nontunai) || 0);

  let iuranTunai = 0;
  let iuranNonTunai = 0;
  const lastPayDateByStudent = {};

  db.iuran.forEach((tx) => {
    const nom = Math.max(0, Number(tx.nominalBayar) || 0);
    if (tx.metode === 'Transfer-QRIS') iuranNonTunai += nom;
    else iuranTunai += nom;
    if (!lastPayDateByStudent[tx.studentId] || tx.tanggal > lastPayDateByStudent[tx.studentId]) {
      lastPayDateByStudent[tx.studentId] = tx.tanggal;
    }
  });

  let pemasukanLainTunai = 0;
  let pemasukanLainNonTunai = 0;
  let pengeluaranTunai = 0;
  let pengeluaranNonTunai = 0;
  let pendingPengeluaranTunai = 0;
  let pendingPengeluaranNonTunai = 0;
  let mutasiKeTunai = 0;
  let mutasiKeNonTunai = 0;
  let pendingAuditCount = 0;
  let approvedAuditCount = 0;
  let rejectedAuditCount = 0;
  let rencanaCount = 0;

  db.kas.forEach((row) => {
    const nom = Math.max(0, Number(row.nominal) || 0);
    const isNonTunai = row.metode === 'Transfer-QRIS';
    const st = row.statusAudit;

    if (row.jenis === 'Pengeluaran') {
      if (st === 'Rencana' || st === 'Rencana Disetujui') {
        rencanaCount += 1;
        return;
      }
      if (st === 'Pending') {
        pendingAuditCount += 1;
        if (isNonTunai) pendingPengeluaranNonTunai += nom;
        else pendingPengeluaranTunai += nom;
      } else if (st === 'Disetujui') {
        approvedAuditCount += 1;
      } else if (st === 'Ditolak') {
        rejectedAuditCount += 1;
        return;
      }
    }
    if (st === 'Ditolak') return;

    if (row.jenis === 'Pemasukan Lain') {
      if (isNonTunai) pemasukanLainNonTunai += nom;
      else pemasukanLainTunai += nom;
    } else if (row.jenis === 'Pengeluaran') {
      if (isNonTunai) pengeluaranNonTunai += nom;
      else pengeluaranTunai += nom;
    } else if (row.jenis === 'Mutasi Kas') {
      // metode = dompet SUMBER dana
      if (isNonTunai) mutasiKeTunai += nom;
      else mutasiKeNonTunai += nom;
    }
  });

  const saldoTunai =
    saldoAwalTunai + iuranTunai + pemasukanLainTunai - pengeluaranTunai + mutasiKeTunai - mutasiKeNonTunai;
  const saldoNonTunai =
    saldoAwalNonTunai + iuranNonTunai + pemasukanLainNonTunai - pengeluaranNonTunai + mutasiKeNonTunai - mutasiKeTunai;
  const pendingPengeluaranTotal = pendingPengeluaranTunai + pendingPengeluaranNonTunai;

  let jumlahSiswaAktif = 0;
  let jumlahLunas = 0;
  let jumlahKurang = 0;
  let jumlahMenunggak = 0;
  let jumlahDispensasiPindah = 0;
  let totalKewajibanAktif = 0;
  let totalTunggakanAktif = 0;
  let totalRealisasiKewajiban = 0;

  const students = db.students
    .filter((s) => !s.deletedAt)
    .map((s) => {
      const dues = calculateStudentDues(s, db.iuran, cfg);
      const isExempt = s.status === 'Dispensasi' || s.status === 'Pindah';
      if (!isExempt) {
        jumlahSiswaAktif += 1;
        totalKewajibanAktif += dues.kewajibanTotal;
        totalRealisasiKewajiban += Math.min(dues.totalBayar, dues.kewajibanTotal);
        totalTunggakanAktif += dues.tunggakanNominal;
        if (dues.statusBayar === 'Lunas') jumlahLunas += 1;
        else if (dues.statusBayar === 'Kurang') jumlahKurang += 1;
        else jumlahMenunggak += 1;
      } else {
        jumlahDispensasiPindah += 1;
      }
      return { ...s, ...dues, lastPaymentDate: lastPayDateByStudent[s.studentId] || '' };
    })
    .sort((a, b) => a.namaLengkap.localeCompare(b.namaLengkap, 'id'));

  const persentaseKepatuhan =
    totalKewajibanAktif > 0
      ? Math.round((totalRealisasiKewajiban / totalKewajibanAktif) * 1000) / 10
      : 100;

  const monthlyMap = {};
  db.iuran.forEach((tx) => {
    const ym = String(tx.tanggal || '').slice(0, 7);
    if (!ym) return;
    if (!monthlyMap[ym]) monthlyMap[ym] = { periode: ym, masuk: 0, keluar: 0 };
    monthlyMap[ym].masuk += Number(tx.nominalBayar) || 0;
  });
  db.kas.forEach((row) => {
    if (['Ditolak', 'Rencana', 'Rencana Disetujui'].includes(row.statusAudit)) return;
    if (row.jenis === 'Mutasi Kas') return;
    const ym = String(row.tanggal || '').slice(0, 7);
    if (!ym) return;
    if (!monthlyMap[ym]) monthlyMap[ym] = { periode: ym, masuk: 0, keluar: 0 };
    if (row.jenis === 'Pemasukan Lain') monthlyMap[ym].masuk += Number(row.nominal) || 0;
    if (row.jenis === 'Pengeluaran') monthlyMap[ym].keluar += Number(row.nominal) || 0;
  });

  return {
    summary: {
      tarifMingguan: tarif,
      mingguAktif,
      saldoAwalTunai,
      saldoAwalNonTunai,
      iuranTunai,
      iuranNonTunai,
      totalIuran: iuranTunai + iuranNonTunai,
      pemasukanLainTunai,
      pemasukanLainNonTunai,
      totalPemasukanLain: pemasukanLainTunai + pemasukanLainNonTunai,
      pengeluaranTunai,
      pengeluaranNonTunai,
      totalPengeluaran: pengeluaranTunai + pengeluaranNonTunai,
      pendingPengeluaranTunai,
      pendingPengeluaranNonTunai,
      pendingPengeluaranTotal,
      mutasiKeTunai,
      mutasiKeNonTunai,
      saldoTunai,
      saldoNonTunai,
      saldoTotal: saldoTunai + saldoNonTunai,
      saldoTerverifikasi: saldoTunai + saldoNonTunai + pendingPengeluaranTotal,
      jumlahSiswaTotal: students.length,
      jumlahSiswaAktif,
      jumlahLunas,
      jumlahKurang,
      jumlahMenunggak,
      jumlahDispensasiPindah,
      totalKewajibanAktif,
      totalRealisasiKewajiban,
      totalTunggakanAktif,
      persentaseKepatuhan,
      pendingAuditCount,
      approvedAuditCount,
      rejectedAuditCount,
      rencanaCount
    },
    students,
    cashflowMonthly: Object.keys(monthlyMap)
      .sort()
      .map((k) => monthlyMap[k])
  };
}

/* ============================================================================
 * OTENTIKASI & HELPER
 * ============================================================================ */

function demoAuth(db, pin) {
  const cleanPin = String(pin || '').trim();
  if (!cleanPin) throw new ApiError('Password / PIN pengurus wajib dimasukkan.', 'AUTH_REQUIRED');

  if (Date.now() < authLockUntil) {
    throw new ApiError(
      'Terlalu banyak percobaan login gagal (5x). Login dikunci sementara selama 5 menit.',
      'AUTH_LOCKED'
    );
  }

  const c = db.config;
  const hasSecond = Boolean(c.pin_bendahara_2 || c.bendahara_2);
  let result = null;

  if (c.pin_bendahara && cleanPin === c.pin_bendahara) {
    const prefix = hasSecond ? 'Bendahara 1' : 'Bendahara';
    result = {
      role: 'Bendahara',
      subRole: 'Bendahara 1',
      actorLabel: c.bendahara ? `${prefix} (${c.bendahara})` : prefix
    };
  } else if (c.pin_bendahara_2 && cleanPin === c.pin_bendahara_2) {
    result = {
      role: 'Bendahara',
      subRole: 'Bendahara 2',
      actorLabel: c.bendahara_2 ? `Bendahara 2 (${c.bendahara_2})` : 'Bendahara 2'
    };
  } else if (c.pin_wali_kelas && cleanPin === c.pin_wali_kelas) {
    result = {
      role: 'Wali Kelas',
      subRole: 'Wali Kelas',
      actorLabel: c.wali_kelas ? `Wali Kelas (${c.wali_kelas})` : 'Wali Kelas'
    };
  }

  if (!result) {
    authFails += 1;
    if (authFails >= 5) {
      authLockUntil = Date.now() + 5 * 60 * 1000;
      authFails = 0;
      throw new ApiError(
        'Password / PIN salah 5 kali berturut-turut. Akses login dikunci selama 5 menit.',
        'AUTH_LOCKED'
      );
    }
    throw new ApiError('Password / PIN tidak valid. Periksa kembali akun dan sandi Anda.', 'AUTH_INVALID');
  }

  authFails = 0;
  return result;
}

export function resetDemoAuthLock() {
  authFails = 0;
  authLockUntil = 0;
}

function demoAdminData(db, auth) {
  const computed = computeDemoAggregates(db);
  const safeConfig = { ...db.config };
  delete safeConfig.pin_bendahara;
  delete safeConfig.pin_bendahara_2;
  delete safeConfig.pin_wali_kelas;

  return {
    role: auth.role,
    subRole: auth.subRole || auth.role,
    actorLabel: auth.actorLabel,
    config: safeConfig,
    summary: computed.summary,
    students: computed.students,
    deletedStudents: db.students.filter((s) => s.deletedAt),
    iuran: [...db.iuran].sort(
      (a, b) => b.tanggal.localeCompare(a.tanggal) || b.createdAt.localeCompare(a.createdAt)
    ),
    kas: [...db.kas].sort(
      (a, b) => b.tanggal.localeCompare(a.tanggal) || b.createdAt.localeCompare(a.createdAt)
    ),
    auditLogs: [...db.auditLogs].sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    archives: [...(db.archives || [])].reverse(),
    cashflowMonthly: computed.cashflowMonthly,
    serverTime: new Date().toISOString()
  };
}

function nextDemoId(list, key, prefix, padLen) {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let max = 0;
  list.forEach((item) => {
    const m = String(item[key] || '').match(re);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return `${prefix}-${String(max + 1).padStart(padLen, '0')}`;
}

function assertNotPeriodLocked(db, auth, tanggal, label) {
  if (auth.role === 'Wali Kelas') return;
  const lock = String(db.config.tanggal_kunci_buku || '').trim();
  if (lock && tanggal && tanggal <= lock) {
    throw new ApiError(
      `${label} (${tanggal}) berada pada periode buku yang sudah dikunci Wali Kelas (s.d. ${lock}).`,
      'PERIOD_LOCKED'
    );
  }
}

function assertSufficientWallet(db, metode, nominal, excludeKasId) {
  const clone = { ...db, kas: db.kas.filter((k) => k.kasId !== excludeKasId) };
  const snap = computeDemoAggregates(clone).summary;
  const available = metode === 'Transfer-QRIS' ? snap.saldoNonTunai : snap.saldoTunai;
  if (nominal > available) {
    const label = metode === 'Transfer-QRIS' ? 'Rekening / Transfer-QRIS' : 'Kas Tunai (Fisik)';
    throw new ApiError(
      `Saldo ${label} tidak mencukupi (tersedia Rp ${Math.max(0, available).toLocaleString('id-ID')}, dibutuhkan Rp ${nominal.toLocaleString('id-ID')}). Lakukan Mutasi Antar-Dompet atau centang opsi Dana Talangan.`,
      'INSUFFICIENT_BALANCE'
    );
  }
}

function normalizeDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function actorLabelFromConfig(c, auth) {
  if (auth.role === 'Wali Kelas') return c.wali_kelas ? `Wali Kelas (${c.wali_kelas})` : 'Wali Kelas';
  if (auth.subRole === 'Bendahara 2') return c.bendahara_2 ? `Bendahara 2 (${c.bendahara_2})` : 'Bendahara 2';
  const hasSecond = Boolean(c.pin_bendahara_2 || c.bendahara_2);
  const prefix = hasSecond ? 'Bendahara 1' : 'Bendahara';
  return c.bendahara ? `${prefix} (${c.bendahara})` : prefix;
}

/* ============================================================================
 * ROUTER DEMO
 * ============================================================================ */

export async function handleDemoRequest(action, pin, payload = {}) {
  await new Promise((r) => setTimeout(r, 90));
  const db = loadDemoDb();

  if (action === 'ping') {
    return {
      app: APP_CONFIG.APP_NAME,
      mode: 'private-login-only',
      status: 'demo',
      serverTime: new Date().toISOString()
    };
  }

  if (action === 'logout') return { loggedOut: true };

  if (action === 'requestPasswordReset') {
    const roleChoice = String(payload.role || 'Wali Kelas').trim();
    if (roleChoice !== 'Wali Kelas') {
      return {
        sent: false,
        manualRequired: true,
        message:
          'Password Bendahara hanya dapat direset oleh Wali Kelas melalui menu Pengaturan Akun -> Manajemen Keamanan Akun (setelah Wali Kelas masuk).'
      };
    }
    if (!db.config.email_wali_kelas) {
      return {
        sent: false,
        manualRequired: true,
        message:
          'Mode Demo / Email Wali Kelas belum diisi. Gunakan password demo Wali Kelas "654321", atau ubah langsung baris pin_wali_kelas pada tab Config_Pengaturan di Google Sheets.'
      };
    }
    return {
      sent: false,
      manualRequired: true,
      message:
        'Pengiriman OTP email hanya aktif pada Google Apps Script online (MailApp). Di Mode Demo gunakan PIN 654321 (Wali Kelas) atau 123456 (Bendahara).'
    };
  }

  if (action === 'confirmPasswordReset') {
    throw new ApiError(
      'Reset password via OTP email hanya tersedia saat terhubung ke Google Apps Script.',
      'VALIDATION_ERROR'
    );
  }

  const auth = demoAuth(db, pin);
  const nowIso = new Date().toISOString();

  const pushAudit = (aksi, targetTabel, dataLama, dataBaru, alasan) => {
    db.auditLogs.unshift({
      logId: nextDemoId(db.auditLogs, 'logId', 'LOG', 5),
      timestamp: nowIso,
      aktor: auth.actorLabel,
      aksi,
      targetTabel,
      dataLama: dataLama ? JSON.stringify(dataLama) : '-',
      dataBaru: dataBaru ? JSON.stringify(dataBaru) : '-',
      alasan: alasan || '-'
    });
  };

  const requireRole = (roles) => {
    if (!roles.includes(auth.role)) {
      throw new ApiError(`Peran "${auth.role}" tidak memiliki izin untuk aksi ini.`, 'FORBIDDEN');
    }
  };

  if (action === 'login') {
    const expectedRole = String(payload.expectedRole || '').trim();
    const expectedSubRole = String(payload.expectedSubRole || '').trim();
    if (expectedRole && auth.role !== expectedRole) {
      throw new ApiError(
        `Password / PIN tersebut tidak terdaftar untuk akun ${expectedRole}. Pastikan pilihan akun sudah sesuai.`,
        'ROLE_MISMATCH'
      );
    }
    if (expectedSubRole && auth.subRole !== expectedSubRole) {
      if (expectedSubRole === 'Bendahara 2' && !String(db.config.pin_bendahara_2 || '').trim()) {
        throw new ApiError(
          'Password Bendahara 2 belum diatur. Masuk terlebih dahulu sebagai Bendahara Kelas atau Wali Kelas untuk mengatur profil & PIN Bendahara 2.',
          'ROLE_MISMATCH'
        );
      }
      throw new ApiError(
        `Password tersebut tidak cocok untuk akun ${expectedSubRole}.`,
        'ROLE_MISMATCH'
      );
    }

    const sekolah = String(payload.namaSekolah || '').trim();
    const semester = String(payload.semester || '').trim();
    const tahunAjaran = String(payload.tahunAjaran || '').trim();
    const hasTransactions = db.iuran.length > 0 || db.kas.length > 0;
    let changed = false;
    let periodWarning = '';

    if (!hasTransactions) {
      if (sekolah && sekolah !== db.config.nama_sekolah) {
        db.config.nama_sekolah = sekolah;
        changed = true;
      }
      if ((semester === 'Ganjil' || semester === 'Genap') && semester !== db.config.semester) {
        db.config.semester = semester;
        changed = true;
      }
      if (tahunAjaran && tahunAjaran !== db.config.tahun_ajaran) {
        db.config.tahun_ajaran = tahunAjaran;
        changed = true;
      }
    } else {
      if (
        sekolah &&
        sekolah !== db.config.nama_sekolah &&
        (!db.config.nama_sekolah || db.config.nama_sekolah === 'Kelas Anda')
      ) {
        db.config.nama_sekolah = sekolah;
        changed = true;
      }
      const diffSem = (semester === 'Ganjil' || semester === 'Genap') && semester !== db.config.semester;
      const diffYear = Boolean(tahunAjaran && db.config.tahun_ajaran && tahunAjaran !== db.config.tahun_ajaran);
      if (diffSem || diffYear) {
        periodWarning = `Buku kas aktif saat ini tercatat untuk Semester ${db.config.semester} (${db.config.tahun_ajaran}). Data aktif tetap ditampilkan agar tidak tertukar; lihat Arsip di menu Laporan atau gunakan Tutup Buku untuk ganti periode.`;
      }
    }

    if (changed) saveDemoDb(db);
    return {
      role: auth.role,
      subRole: auth.subRole,
      actorLabel: auth.actorLabel,
      sessionToken: `demo-${Date.now().toString(36)}`,
      periodWarning,
      adminData: demoAdminData(db, auth)
    };
  }

  if (action === 'getAdminData') {
    return demoAdminData(db, auth);
  }

  /* ---------------- Wali Kelas (Auditor / Governance) ---------------- */

  if (action === 'auditKas') {
    requireRole(['Wali Kelas']);
    const row = db.kas.find((k) => k.kasId === payload.kasId);
    if (!row) throw new ApiError('Transaksi kas tidak ditemukan.', 'NOT_FOUND');
    const status = payload.statusAudit || 'Disetujui';
    if (!['Disetujui', 'Ditolak', 'Rencana Disetujui'].includes(status)) {
      throw new ApiError('Keputusan audit tidak valid.', 'VALIDATION_ERROR');
    }
    if (status === 'Ditolak' && !String(payload.alasan || '').trim()) {
      throw new ApiError('Alasan penolakan wajib diisi.', 'VALIDATION_ERROR');
    }
    const oldRow = { ...row };
    row.statusAudit = status;
    row.catatanAudit = payload.alasan || 'Verifikasi disetujui Wali Kelas';
    pushAudit(
      status === 'Ditolak' ? 'REJECT_AUDIT' : 'APPROVE_AUDIT',
      'Buku_Kas_Umum',
      oldRow,
      row,
      row.catatanAudit
    );
    saveDemoDb(db);
    return { kas: row, adminData: demoAdminData(db, auth) };
  }

  if (action === 'reopenKas') {
    requireRole(['Wali Kelas']);
    const row = db.kas.find((k) => k.kasId === payload.kasId);
    if (!row) throw new ApiError('Transaksi kas tidak ditemukan.', 'NOT_FOUND');
    const alasan = String(payload.alasan || '').trim();
    if (!alasan) throw new ApiError('Alasan pembukaan kembali wajib diisi.', 'VALIDATION_ERROR');
    const oldRow = { ...row };
    row.statusAudit = 'Pending';
    row.catatanAudit = `Dibuka kembali oleh Wali Kelas: ${alasan}`;
    pushAudit('REOPEN_AUDIT', 'Buku_Kas_Umum', oldRow, row, alasan);
    saveDemoDb(db);
    return { kas: row, adminData: demoAdminData(db, auth) };
  }

  if (action === 'updateSecurityPins') {
    requireRole(['Wali Kelas']);
    const wPin = String(payload.pin_wali_kelas || '').trim();
    const bPin = String(payload.pin_bendahara || '').trim();
    if (!wPin && !bPin) throw new ApiError('Isi minimal satu PIN baru.', 'VALIDATION_ERROR');
    if ((wPin && wPin.length < 4) || (bPin && bPin.length < 4)) {
      throw new ApiError('PIN minimal 4 karakter.', 'VALIDATION_ERROR');
    }
    const nextW = wPin || db.config.pin_wali_kelas;
    const nextB = bPin || db.config.pin_bendahara;
    if (nextW === nextB) throw new ApiError('PIN Bendahara dan Wali Kelas tidak boleh sama.', 'VALIDATION_ERROR');
    db.config.pin_wali_kelas = nextW;
    db.config.pin_bendahara = nextB;
    pushAudit('UPDATE_SECURITY_PINS', 'Config_Pengaturan', { note: '***REDACTED***' }, { updated: true }, payload.alasan || 'Update PIN oleh Wali Kelas');
    saveDemoDb(db);
    return { newWaliPinChanged: Boolean(wPin), adminData: demoAdminData(db, auth) };
  }

  if (action === 'closeSemesterBook') {
    requireRole(['Wali Kelas']);
    const alasan = String(payload.alasan || '').trim();
    if (!alasan) throw new ApiError('Catatan tutup buku semester wajib diisi.', 'VALIDATION_ERROR');
    const computed = computeDemoAggregates(db);
    const oldSemester = db.config.semester;
    const oldTahun = db.config.tahun_ajaran;
    const nextSemester = payload.nextSemester || (oldSemester === 'Ganjil' ? 'Genap' : 'Ganjil');
    db.archives = db.archives || [];
    db.archives.push({
      arsipId: `ARS-${Date.now().toString(36)}`,
      semester: oldSemester,
      tahun_ajaran: oldTahun,
      closedAt: nowIso,
      closedBy: auth.actorLabel,
      summary: computed.summary,
      iuran: [...db.iuran],
      kas: [...db.kas]
    });
    const carryTunai = Math.max(0, computed.summary.saldoTunai);
    const carryNon = Math.max(0, computed.summary.saldoNonTunai);
    db.iuran = [];
    db.kas = [];
    db.config.saldo_awal_tunai = String(carryTunai);
    db.config.saldo_awal_nontunai = String(carryNon);
    db.config.semester = nextSemester;
    if (payload.nextTahunAjaran) db.config.tahun_ajaran = String(payload.nextTahunAjaran).trim();
    db.config.minggu_aktif = '1';
    db.config.riwayat_tarif_json = '';
    db.config.tanggal_kunci_buku = '';
    pushAudit('CLOSE_SEMESTER_BOOK', 'Config_Pengaturan', { semester: oldSemester, summary: computed.summary }, { semester: nextSemester, saldo_awal_tunai: carryTunai, saldo_awal_nontunai: carryNon }, alasan);
    saveDemoDb(db);
    return { closedSemester: oldSemester, nextSemester, adminData: demoAdminData(db, auth) };
  }

  /* ---------------- Pengaturan (Wali Kelas & Bendahara) ---------------- */

  if (action === 'updateConfig') {
    requireRole(['Bendahara', 'Wali Kelas']);
    const updates = payload.updates || {};
    if (auth.role === 'Bendahara' && String(updates.pin_wali_kelas || '').trim()) {
      throw new ApiError('Bendahara tidak diizinkan mengubah PIN Wali Kelas.', 'FORBIDDEN');
    }
    const locked = String(db.config.kunci_parameter_kas || 'TIDAK').toUpperCase() === 'YA';
    const bendaharaKeys = [
      'bendahara', 'nis_bendahara', 'wa_bendahara', 'bendahara_2', 'nis_bendahara_2', 'wa_bendahara_2',
      'info_rekening', 'nama_sekolah', 'nama_kelas', 'tahun_ajaran', 'semester', 'kota_surat',
      'drive_folder_id_nota', 'nota_drive_publik', 'pin_bendahara', 'pin_bendahara_2'
    ];
    if (!locked) {
      bendaharaKeys.push('tarif_mingguan', 'minggu_aktif', 'saldo_awal_tunai', 'saldo_awal_nontunai');
    }
    const allowedKeys =
      auth.role === 'Wali Kelas'
        ? [
            'wali_kelas', 'nip_wali_kelas', 'wa_wali_kelas', 'email_wali_kelas',
            'nama_sekolah', 'nama_kelas', 'tahun_ajaran', 'semester', 'kota_surat',
            'tarif_mingguan', 'minggu_aktif', 'saldo_awal_tunai', 'saldo_awal_nontunai',
            'kunci_parameter_kas', 'tanggal_kunci_buku', 'nota_drive_publik',
            'pin_wali_kelas', 'pin_bendahara', 'pin_bendahara_2'
          ]
        : bendaharaKeys;

    const numericKeys = ['tarif_mingguan', 'minggu_aktif', 'saldo_awal_tunai', 'saldo_awal_nontunai'];
    const oldCfg = { ...db.config };
    const candidate = { ...db.config };

    Object.keys(updates).forEach((k) => {
      if (!allowedKeys.includes(k) || updates[k] === undefined || updates[k] === null) return;
      let v = String(updates[k]).trim();
      if (numericKeys.includes(k)) {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) {
          throw new ApiError(`${k} harus berupa angka 0 atau lebih.`, 'VALIDATION_ERROR');
        }
        v = String(Math.round(n));
      }
      if (['pin_bendahara', 'pin_bendahara_2', 'pin_wali_kelas'].includes(k)) {
        if (v === '') return;
        if (v.length < 4) throw new ApiError('Password / PIN minimal 4 karakter.', 'VALIDATION_ERROR');
      }
      candidate[k] = v;
    });

    const p1 = candidate.pin_bendahara;
    const p2 = candidate.pin_bendahara_2;
    const pw = candidate.pin_wali_kelas;
    if (p1 === pw || (p2 && (p2 === pw || p2 === p1))) {
      throw new ApiError('Password / PIN Wali Kelas, Bendahara 1, dan Bendahara 2 tidak boleh sama.', 'VALIDATION_ERROR');
    }

    const oldTarif = Number(oldCfg.tarif_mingguan) || 0;
    const newTarif = Number(candidate.tarif_mingguan) || 0;
    const activeW = Math.max(1, Number(candidate.minggu_aktif) || 1);
    if (newTarif > 0 && newTarif !== oldTarif) {
      const hist = parseTariffHistory(oldCfg.riwayat_tarif_json, oldTarif || newTarif).filter(
        (h) => h.mulai < activeW
      );
      hist.push({ mulai: activeW, tarif: newTarif });
      hist.sort((a, b) => a.mulai - b.mulai);
      candidate.riwayat_tarif_json = JSON.stringify(hist);
    }

    Object.assign(db.config, candidate);
    const changedKeys = Object.keys(updates).filter(
      (k) => allowedKeys.includes(k) && String(oldCfg[k] ?? '') !== String(db.config[k] ?? '')
    );
    if (changedKeys.length > 0) {
      pushAudit('UPDATE_CONFIG', 'Config_Pengaturan', { updated: true }, { updated: changedKeys }, payload.alasan || 'Update config');
    }
    saveDemoDb(db);
    const refreshedAuth = { ...auth, actorLabel: actorLabelFromConfig(db.config, auth) };
    return {
      updatedKeys: changedKeys,
      actorLabel: refreshedAuth.actorLabel,
      adminData: demoAdminData(db, refreshedAuth)
    };
  }

  if (action === 'saveCashOpname') {
    requireRole(['Bendahara', 'Wali Kelas']);
    const fisik = Number(payload.fisikTunai);
    if (!Number.isFinite(fisik) || fisik < 0) {
      throw new ApiError('Hitung fisik tunai harus berupa angka 0 atau lebih.', 'VALIDATION_ERROR');
    }
    const bukuTunai = Number(payload.bukuTunai) || 0;
    let list = [];
    try {
      list = JSON.parse(db.config.riwayat_opname_json || '[]');
    } catch (e) {
      list = [];
    }
    const selisih = Math.round(fisik) - bukuTunai;
    const record = {
      id: `OPN-${Date.now()}`,
      tanggal: todayIsoDate(),
      timestamp: nowIso,
      fisikTunai: Math.round(fisik),
      bukuTunai,
      bukuNonTunai: Number(payload.bukuNonTunai) || 0,
      selisih,
      catatan: String(payload.catatan || '').trim() || (selisih === 0 ? 'Saldo fisik sesuai buku' : 'Terdapat selisih fisik'),
      pemeriksa: auth.actorLabel
    };
    list.unshift(record);
    db.config.riwayat_opname_json = JSON.stringify(list.slice(0, 36));
    pushAudit('SAVE_CASH_OPNAME', 'Config_Pengaturan', null, record, record.catatan);
    saveDemoDb(db);
    return { opnameRecord: record, adminData: demoAdminData(db, auth) };
  }

  if (action === 'savePatunganProgram') {
    requireRole(['Bendahara', 'Wali Kelas']);
    let programs = [];
    try {
      programs = JSON.parse(db.config.program_patungan_json || '[]');
    } catch (e) {
      programs = [];
    }
    const mode = payload.mode || 'create';
    if (mode === 'delete') {
      programs = programs.filter((p) => p.id !== payload.id);
    } else if (mode === 'toggle') {
      programs = programs.map((p) =>
        p.id === payload.id ? { ...p, status: p.status === 'Selesai' ? 'Aktif' : 'Selesai' } : p
      );
    } else {
      const nama = String(payload.nama || '').trim();
      if (!nama) throw new ApiError('Nama program patungan wajib diisi.', 'VALIDATION_ERROR');
      const target = Math.round(Number(payload.targetPerSiswa));
      if (!Number.isFinite(target) || target <= 0) {
        throw new ApiError('Nominal per siswa harus lebih dari 0.', 'VALIDATION_ERROR');
      }
      programs.unshift({
        id: `EVT-${String(programs.length + 1).padStart(2, '0')}-${String(Date.now()).slice(-4)}`,
        nama,
        targetPerSiswa: target,
        keterangan: String(payload.keterangan || '').trim(),
        status: 'Aktif',
        createdAt: todayIsoDate()
      });
    }
    db.config.program_patungan_json = JSON.stringify(programs);
    pushAudit('UPDATE_PATUNGAN_PROGRAM', 'Config_Pengaturan', null, { totalPrograms: programs.length, mode }, payload.alasan || 'Pembaruan program patungan');
    saveDemoDb(db);
    return { programs, adminData: demoAdminData(db, auth) };
  }

  if (action === 'incrementMingguAktif') {
    requireRole(['Bendahara', 'Wali Kelas']);
    const prev = Math.max(0, Number(db.config.minggu_aktif) || 0);
    const next = prev + 1;
    db.config.minggu_aktif = String(next);
    pushAudit('INCREMENT_WEEK', 'Config_Pengaturan', { minggu_aktif: prev }, { minggu_aktif: next }, payload.alasan || `Tambah minggu aktif ke-${next}`);
    saveDemoDb(db);
    return { mingguAktif: next, adminData: demoAdminData(db, auth) };
  }

  /* ---------------- Master Siswa (Bendahara & Wali Kelas) ---------------- */

  if (['createSiswa', 'updateSiswa', 'deleteSiswa', 'restoreSiswa', 'bulkImportSiswa'].includes(action)) {
    requireRole(['Bendahara', 'Wali Kelas']);

    if (action === 'createSiswa') {
      const nisn = normalizeDigits(payload.nisn);
      const nama = String(payload.namaLengkap || '').trim();
      if (!nama) throw new ApiError('Nama lengkap siswa wajib diisi.', 'VALIDATION_ERROR');
      if (nisn.length < 4) throw new ApiError('NISN wajib diisi minimal 4 digit.', 'VALIDATION_ERROR');
      if (db.students.some((s) => !s.deletedAt && s.nisn === nisn)) {
        throw new ApiError(`Siswa aktif dengan NISN ${nisn} sudah terdaftar.`, 'DUPLICATE_NISN');
      }
      const status = payload.status || 'Aktif';
      const rowData = {
        nisn,
        namaLengkap: nama,
        gender: payload.gender === 'P' ? 'P' : 'L',
        noWa: normalizeDigits(payload.noWa),
        status,
        mingguMulai: Math.max(1, parseInt(payload.mingguMulai, 10) || 1),
        tglNonaktif: status !== 'Aktif' ? payload.tglNonaktif || todayIsoDate() : '',
        deletedAt: ''
      };
      const archived = db.students.find((s) => s.deletedAt && s.nisn === nisn);
      if (archived) {
        const oldRow = { ...archived };
        Object.assign(archived, rowData);
        pushAudit('RESTORE_SISWA', 'Master_Siswa', oldRow, archived, 'Pemulihan otomatis siswa terhapus dengan NISN yang sama');
        saveDemoDb(db);
        return { student: archived, restored: true, adminData: demoAdminData(db, auth) };
      }
      const created = { studentId: nextDemoId(db.students, 'studentId', 'SIS', 3), ...rowData };
      db.students.push(created);
      pushAudit('CREATE', 'Master_Siswa', null, created, payload.alasan || 'Tambah siswa');
      saveDemoDb(db);
      return { student: created, adminData: demoAdminData(db, auth) };
    }

    if (action === 'updateSiswa') {
      const idx = db.students.findIndex((s) => s.studentId === payload.studentId && !s.deletedAt);
      if (idx === -1) throw new ApiError('Siswa tidak ditemukan.', 'NOT_FOUND');
      const oldRow = { ...db.students[idx] };
      const merged = {
        ...oldRow,
        ...payload,
        nisn: payload.nisn !== undefined ? normalizeDigits(payload.nisn) : oldRow.nisn,
        noWa: payload.noWa !== undefined ? normalizeDigits(payload.noWa) : oldRow.noWa,
        mingguMulai: Math.max(1, parseInt(payload.mingguMulai || oldRow.mingguMulai, 10) || 1)
      };
      delete merged.alasan;
      if (merged.nisn.length < 4) throw new ApiError('NISN wajib diisi minimal 4 digit.', 'VALIDATION_ERROR');
      if (db.students.some((s) => !s.deletedAt && s.studentId !== merged.studentId && s.nisn === merged.nisn)) {
        throw new ApiError(`NISN ${merged.nisn} sudah digunakan siswa lain.`, 'DUPLICATE_NISN');
      }
      if (merged.status === 'Aktif') merged.tglNonaktif = '';
      else if (!merged.tglNonaktif) merged.tglNonaktif = todayIsoDate();
      db.students[idx] = merged;
      pushAudit('UPDATE', 'Master_Siswa', oldRow, merged, payload.alasan || 'Update siswa');
      saveDemoDb(db);
      return { student: merged, adminData: demoAdminData(db, auth) };
    }

    if (action === 'deleteSiswa') {
      const idx = db.students.findIndex((s) => s.studentId === payload.studentId && !s.deletedAt);
      if (idx === -1) throw new ApiError('Siswa tidak ditemukan.', 'NOT_FOUND');
      if (!String(payload.alasan || '').trim()) {
        throw new ApiError('Alasan penghapusan siswa wajib diisi.', 'VALIDATION_ERROR');
      }
      const oldRow = { ...db.students[idx] };
      db.students[idx].deletedAt = nowIso;
      pushAudit('SOFT_DELETE', 'Master_Siswa', oldRow, db.students[idx], payload.alasan);
      saveDemoDb(db);
      return { deletedId: payload.studentId, adminData: demoAdminData(db, auth) };
    }

    if (action === 'restoreSiswa') {
      const row = db.students.find((s) => s.studentId === payload.studentId);
      if (!row) throw new ApiError('Siswa tidak ditemukan di arsip.', 'NOT_FOUND');
      if (!row.deletedAt) throw new ApiError(`Siswa ${row.studentId} sudah berstatus aktif.`, 'VALIDATION_ERROR');
      const oldRow = { ...row };
      row.deletedAt = '';
      pushAudit('RESTORE_SISWA', 'Master_Siswa', oldRow, row, payload.alasan || 'Pemulihan data siswa dari arsip');
      saveDemoDb(db);
      return { student: row, adminData: demoAdminData(db, auth) };
    }

    if (action === 'bulkImportSiswa') {
      const items = Array.isArray(payload.students) ? payload.students : [];
      if (items.length === 0) throw new ApiError('Daftar siswa yang diimpor kosong.', 'VALIDATION_ERROR');
      const activeNisn = new Set(db.students.filter((s) => !s.deletedAt).map((s) => s.nisn));
      let importedCount = 0;
      const skipped = [];
      items.forEach((item, idx) => {
        const nisn = normalizeDigits(item.nisn);
        const nama = String(item.namaLengkap || '').trim();
        if (!nama || nisn.length < 4 || activeNisn.has(nisn)) {
          skipped.push({ index: idx, nisn });
          return;
        }
        activeNisn.add(nisn);
        db.students.push({
          studentId: nextDemoId(db.students, 'studentId', 'SIS', 3),
          nisn,
          namaLengkap: nama,
          gender: item.gender === 'P' ? 'P' : 'L',
          noWa: normalizeDigits(item.noWa),
          status: 'Aktif',
          mingguMulai: Math.max(1, parseInt(item.mingguMulai, 10) || 1),
          tglNonaktif: '',
          deletedAt: ''
        });
        importedCount += 1;
      });
      if (importedCount > 0) {
        pushAudit('BULK_IMPORT', 'Master_Siswa', null, { importedCount }, payload.alasan || 'Impor siswa');
        saveDemoDb(db);
      }
      return { importedCount, skipped, adminData: demoAdminData(db, auth) };
    }
  }

  /* ---------------- Operasional Kas (khusus Bendahara) ---------------- */

  requireRole(['Bendahara']);

  if (action === 'createIuran' || action === 'batchCreateIuran') {
    const isBatch = action === 'batchCreateIuran';
    const items = isBatch ? payload.items : [payload];
    if (!Array.isArray(items) || items.length === 0) {
      throw new ApiError('Daftar centang iuran yang akan disimpan kosong.', 'VALIDATION_ERROR');
    }

    const created = [];
    let nextNum = 0;
    db.iuran.forEach((t) => {
      const m = String(t.trxId).match(/^TRX-(\d+)$/);
      if (m) nextNum = Math.max(nextNum, parseInt(m[1], 10));
    });

    items.forEach((item) => {
      const student = db.students.find((s) => s.studentId === item.studentId && !s.deletedAt);
      if (!student) throw new ApiError(`Siswa ${item.studentId} tidak ditemukan.`, 'NOT_FOUND');
      const nominal = Math.round(Number(item.nominalBayar));
      if (!Number.isFinite(nominal) || nominal <= 0) {
        throw new ApiError('Nominal bayar harus berupa angka lebih dari 0.', 'VALIDATION_ERROR');
      }
      const metode = item.metode || payload.metode || 'Tunai';
      if (!['Tunai', 'Transfer-QRIS'].includes(metode)) {
        throw new ApiError('Metode pembayaran harus Tunai atau Transfer-QRIS.', 'VALIDATION_ERROR');
      }
      const tanggal = item.tanggal || payload.tanggal || todayIsoDate();
      assertNotPeriodLocked(db, auth, tanggal, 'Tanggal transaksi iuran');
      nextNum += 1;
      created.push({
        trxId: `TRX-${String(nextNum).padStart(5, '0')}`,
        tanggal,
        studentId: student.studentId,
        nominalBayar: nominal,
        metode,
        keterangan: item.keterangan || (isBatch ? 'Centang kas mingguan' : ''),
        dicatatOleh: auth.actorLabel,
        createdAt: nowIso
      });
    });

    created.forEach((t) => db.iuran.push(t));
    if (isBatch) {
      pushAudit(
        'BATCH_CREATE_IURAN',
        'Transaksi_Iuran',
        null,
        { count: created.length, totalNominal: created.reduce((a, t) => a + t.nominalBayar, 0) },
        payload.alasan || `Simpan centang kas mingguan (${created.length} siswa)`
      );
    } else {
      pushAudit('CREATE', 'Transaksi_Iuran', null, created[0], `Catat iuran ${created[0].studentId}`);
    }
    saveDemoDb(db);
    return isBatch
      ? {
          savedCount: created.length,
          totalNominal: created.reduce((a, t) => a + t.nominalBayar, 0),
          adminData: demoAdminData(db, auth)
        }
      : { transaction: created[0], adminData: demoAdminData(db, auth) };
  }

  if (action === 'updateIuran') {
    const idx = db.iuran.findIndex((t) => t.trxId === payload.trxId);
    if (idx === -1) throw new ApiError('Transaksi iuran tidak ditemukan.', 'NOT_FOUND');
    if (!String(payload.alasan || '').trim()) {
      throw new ApiError('Alasan koreksi iuran wajib diisi.', 'VALIDATION_ERROR');
    }
    const oldRow = { ...db.iuran[idx] };
    assertNotPeriodLocked(db, auth, oldRow.tanggal, 'Transaksi iuran periode terkunci');
    const nominal =
      payload.nominalBayar !== undefined ? Math.round(Number(payload.nominalBayar)) : oldRow.nominalBayar;
    if (!Number.isFinite(nominal) || nominal <= 0) {
      throw new ApiError('Nominal bayar harus berupa angka lebih dari 0.', 'VALIDATION_ERROR');
    }
    const metode = payload.metode !== undefined ? payload.metode : oldRow.metode;
    if (!['Tunai', 'Transfer-QRIS'].includes(metode)) {
      throw new ApiError('Metode pembayaran tidak valid.', 'VALIDATION_ERROR');
    }
    db.iuran[idx] = {
      ...oldRow,
      tanggal: payload.tanggal !== undefined ? payload.tanggal : oldRow.tanggal,
      nominalBayar: nominal,
      metode,
      keterangan: payload.keterangan !== undefined ? payload.keterangan : oldRow.keterangan
    };
    pushAudit('UPDATE', 'Transaksi_Iuran', oldRow, db.iuran[idx], payload.alasan);
    saveDemoDb(db);
    return { transaction: db.iuran[idx], adminData: demoAdminData(db, auth) };
  }

  if (action === 'deleteIuran') {
    const idx = db.iuran.findIndex((t) => t.trxId === payload.trxId);
    if (idx === -1) throw new ApiError('Transaksi tidak ditemukan.', 'NOT_FOUND');
    if (!String(payload.alasan || '').trim()) {
      throw new ApiError('Alasan penghapusan transaksi wajib diisi.', 'VALIDATION_ERROR');
    }
    assertNotPeriodLocked(db, auth, db.iuran[idx].tanggal, 'Transaksi iuran periode terkunci');
    const [removed] = db.iuran.splice(idx, 1);
    pushAudit('DELETE', 'Transaksi_Iuran', removed, null, payload.alasan);
    saveDemoDb(db);
    return { deletedId: payload.trxId, adminData: demoAdminData(db, auth) };
  }

  if (action === 'createKas') {
    const jenis = payload.jenis;
    if (!['Pemasukan Lain', 'Pengeluaran', 'Mutasi Kas'].includes(jenis)) {
      throw new ApiError('Jenis transaksi kas harus Pemasukan Lain, Pengeluaran, atau Mutasi Kas.', 'VALIDATION_ERROR');
    }
    if (!String(payload.kategori || '').trim()) throw new ApiError('Kategori wajib diisi.', 'VALIDATION_ERROR');
    if (!String(payload.uraian || '').trim()) throw new ApiError('Uraian transaksi wajib diisi.', 'VALIDATION_ERROR');
    const nominal = Math.round(Number(payload.nominal));
    if (!Number.isFinite(nominal) || nominal <= 0) {
      throw new ApiError('Nominal harus berupa angka lebih dari 0.', 'VALIDATION_ERROR');
    }
    if (!['Tunai', 'Transfer-QRIS'].includes(payload.metode)) {
      throw new ApiError('Metode pembayaran harus Tunai atau Transfer-QRIS.', 'VALIDATION_ERROR');
    }
    const tanggal = payload.tanggal || todayIsoDate();
    assertNotPeriodLocked(db, auth, tanggal, 'Tanggal transaksi buku kas');

    const isRencana = jenis === 'Pengeluaran' && payload.isRencana === true;
    if ((jenis === 'Pengeluaran' && !isRencana && !payload.izinkanDanaTalangan) || jenis === 'Mutasi Kas') {
      assertSufficientWallet(db, payload.metode, nominal, null);
    }

    const kasId = nextDemoId(db.kas, 'kasId', 'KAS', 5);
    const notaUrl =
      payload.linkFotoNota || (payload.notaFile && payload.notaFile.base64 ? payload.notaFile.base64 : '');
    const created = {
      kasId,
      tanggal,
      jenis,
      kategori: payload.kategori,
      uraian: payload.uraian,
      nominal,
      metode: payload.metode,
      linkFotoNota: notaUrl,
      statusAudit: isRencana ? 'Rencana' : jenis === 'Pengeluaran' ? 'Pending' : 'Disetujui',
      catatanAudit: isRencana
        ? 'Pengajuan rencana belanja menunggu izin Wali Kelas'
        : jenis === 'Pengeluaran'
          ? ''
          : '-',
      dicatatOleh: auth.actorLabel,
      createdAt: nowIso
    };
    db.kas.push(created);
    pushAudit(isRencana ? 'CREATE_RENCANA' : 'CREATE', 'Buku_Kas_Umum', null, created, `Catat ${isRencana ? 'Rencana Belanja' : jenis}`);
    saveDemoDb(db);
    return { kas: created, adminData: demoAdminData(db, auth) };
  }

  if (action === 'updateKas') {
    const idx = db.kas.findIndex((k) => k.kasId === payload.kasId);
    if (idx === -1) throw new ApiError('Transaksi kas tidak ditemukan.', 'NOT_FOUND');
    if (!String(payload.alasan || '').trim()) {
      throw new ApiError('Alasan koreksi buku kas wajib diisi.', 'VALIDATION_ERROR');
    }
    const oldRow = { ...db.kas[idx] };
    assertNotPeriodLocked(db, auth, oldRow.tanggal, 'Transaksi kas periode terkunci');
    if (oldRow.jenis === 'Pengeluaran' && oldRow.statusAudit === 'Disetujui') {
      throw new ApiError('Transaksi sudah disetujui Wali Kelas dan terkunci.', 'AUDIT_LOCKED');
    }
    const jenis = payload.jenis || oldRow.jenis;
    const nominal =
      payload.nominal !== undefined ? Math.round(Number(payload.nominal)) : oldRow.nominal;
    const metode = payload.metode || oldRow.metode;
    const tanggal = payload.tanggal || oldRow.tanggal;
    assertNotPeriodLocked(db, auth, tanggal, 'Tanggal baru transaksi kas');
    const isStillRencana = jenis === 'Pengeluaran' && payload.isRencana === true && !payload.realisasikanRencana;

    if ((jenis === 'Pengeluaran' && !isStillRencana && !payload.izinkanDanaTalangan) || jenis === 'Mutasi Kas') {
      assertSufficientWallet(db, metode, nominal, oldRow.kasId);
    }

    const notaUrl =
      payload.notaFile && payload.notaFile.base64
        ? payload.notaFile.base64
        : payload.linkFotoNota !== undefined
          ? payload.linkFotoNota
          : oldRow.linkFotoNota;

    db.kas[idx] = {
      ...oldRow,
      jenis,
      tanggal,
      kategori: payload.kategori || oldRow.kategori,
      uraian: payload.uraian || oldRow.uraian,
      nominal,
      metode,
      linkFotoNota: notaUrl,
      statusAudit: isStillRencana ? 'Rencana' : jenis === 'Pengeluaran' ? 'Pending' : 'Disetujui',
      catatanAudit: isStillRencana
        ? 'Rencana belanja diperbarui'
        : jenis === 'Pengeluaran'
          ? payload.realisasikanRencana
            ? 'Realisasi dari rencana belanja yang disetujui'
            : ''
          : '-'
    };
    pushAudit('UPDATE', 'Buku_Kas_Umum', oldRow, db.kas[idx], payload.alasan);
    saveDemoDb(db);
    return { kas: db.kas[idx], adminData: demoAdminData(db, auth) };
  }

  if (action === 'deleteKas') {
    const idx = db.kas.findIndex((k) => k.kasId === payload.kasId);
    if (idx === -1) throw new ApiError('Transaksi kas tidak ditemukan.', 'NOT_FOUND');
    if (!String(payload.alasan || '').trim()) {
      throw new ApiError('Alasan penghapusan kas wajib diisi.', 'VALIDATION_ERROR');
    }
    assertNotPeriodLocked(db, auth, db.kas[idx].tanggal, 'Transaksi kas periode terkunci');
    if (db.kas[idx].jenis === 'Pengeluaran' && db.kas[idx].statusAudit === 'Disetujui') {
      throw new ApiError('Transaksi sudah disetujui Wali Kelas dan terkunci.', 'AUDIT_LOCKED');
    }
    const [removed] = db.kas.splice(idx, 1);
    pushAudit('DELETE', 'Buku_Kas_Umum', removed, null, payload.alasan);
    saveDemoDb(db);
    return { deletedId: payload.kasId, adminData: demoAdminData(db, auth) };
  }

  throw new ApiError(`Aksi "${action}" tidak dikenali.`, 'UNKNOWN_ACTION');
}
