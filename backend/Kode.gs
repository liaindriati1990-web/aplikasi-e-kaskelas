/**
 * ============================================================================
 * E-KAS KELAS — BACKEND API & DATABASE ENGINE (Google Apps Script)
 * ============================================================================
 * Mode Privat (Login-Only) untuk Jenjang SMA/SMK — Kontrol Maker-Checker:
 * - Bendahara (Maker): Manajemen siswa, iuran mingguan (cicilan/rapel),
 *   pemasukan lain, pengeluaran + upload foto nota Drive, & parameter kelas.
 * - Wali Kelas (Auditor): Review foto nota, Setujui/Tolak pengeluaran
 *   dengan catatan langsung pada baris kas, buka kembali (reopen) kas yang
 *   terkunci, reset PIN Bendahara, Cash Opname, & LPJ.
 *
 * Keamanan & Integritas:
 * 1. Tidak ada endpoint data publik (hanya ping untuk cek koneksi).
 * 2. LockService.getScriptLock() + SpreadsheetApp.flush() di semua aksi tulis.
 * 3. Transaksi Pengeluaran berstatus "Disetujui" terkunci dari edit/hapus
 *    Bendahara sampai dibuka kembali oleh Wali Kelas.
 * 4. Bendahara tidak dapat mengubah PIN Wali Kelas.
 * 5. Kolom mingguMulai pada Master_Siswa untuk siswa pindahan masuk.
 * ============================================================================
 */

const APP_NAME = 'E-KasKelas';
const TIMEZONE = 'Asia/Jakarta';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

const SHEETS = {
  CONFIG: 'Config_Pengaturan',
  SISWA: 'Master_Siswa',
  IURAN: 'Transaksi_Iuran',
  KAS: 'Buku_Kas_Umum',
  AUDIT: 'Audit_Log',
  ARSIP: 'Arsip_Semester'
};

const HEADERS = {
  Config_Pengaturan: ['key', 'value'],
  Master_Siswa: [
    'studentId',
    'nisn',
    'namaLengkap',
    'gender',
    'noWa',
    'status',
    'mingguMulai',
    'tglNonaktif',
    'deletedAt'
  ],
  Transaksi_Iuran: [
    'trxId',
    'tanggal',
    'studentId',
    'nominalBayar',
    'metode',
    'keterangan',
    'dicatatOleh',
    'createdAt'
  ],
  Buku_Kas_Umum: [
    'kasId',
    'tanggal',
    'jenis',
    'kategori',
    'uraian',
    'nominal',
    'metode',
    'linkFotoNota',
    'statusAudit',
    'catatanAudit',
    'dicatatOleh',
    'createdAt'
  ],
  Audit_Log: [
    'logId',
    'timestamp',
    'aktor',
    'aksi',
    'targetTabel',
    'dataLama',
    'dataBaru',
    'alasan'
  ],
  Arsip_Semester: [
    'arsipId',
    'tahunAjaran',
    'semester',
    'closedAt',
    'closedBy',
    'summaryJson',
    'iuranJson',
    'kasJson'
  ]
};

// Kolom (1-based) berformat plain-text '@' agar nol di depan & tanggal ISO utuh.
const TEXT_COLUMN_INDICES = {
  Config_Pengaturan: [1, 2],
  Master_Siswa: [1, 2, 5, 8, 9],
  Transaksi_Iuran: [1, 2, 3, 8],
  Buku_Kas_Umum: [1, 2, 12],
  Audit_Log: [1, 2, 6, 7],
  Arsip_Semester: [1, 2, 3, 4, 6, 7, 8]
};

const DEFAULT_CONFIG = [
  ['nama_sekolah', 'SMAN 20 Tebo'],
  ['nama_kelas', 'XI IPA 2'],
  ['tahun_ajaran', '2026/2027'],
  ['semester', 'Ganjil'],
  ['kota_surat', 'Tebo'],
  ['wali_kelas', 'Drs. Hendra Wijaya, M.Pd.'],
  ['nip_wali_kelas', '19780412 200501 1 008'],
  ['wa_wali_kelas', ''],
  ['email_wali_kelas', ''],
  ['bendahara', 'Nadia Kusuma'],
  ['nis_bendahara', '242510042'],
  ['wa_bendahara', ''],
  ['bendahara_2', ''],
  ['nis_bendahara_2', ''],
  ['wa_bendahara_2', ''],
  ['info_rekening', ''],
  ['tarif_mingguan', '5000'],
  ['minggu_aktif', '8'],
  ['saldo_awal_tunai', '150000'],
  ['saldo_awal_nontunai', '100000'],
  ['pin_bendahara', '123456'],
  ['pin_bendahara_2', ''],
  ['pin_wali_kelas', '654321'],
  ['drive_folder_id_nota', ''],
  ['kunci_parameter_kas', 'TIDAK'],
  ['tanggal_kunci_buku', ''],
  ['nota_drive_publik', 'LINK'],
  ['riwayat_tarif_json', ''],
  ['program_patungan_json', ''],
  ['riwayat_opname_json', '']
];

const SENSITIVE_CONFIG_KEYS = ['pin_bendahara', 'pin_bendahara_2', 'pin_wali_kelas'];
const VALID_METODE = ['Tunai', 'Transfer-QRIS'];
const VALID_JENIS_KAS = ['Pemasukan Lain', 'Pengeluaran', 'Mutasi Kas'];
const VALID_STATUS_SISWA = ['Aktif', 'Dispensasi', 'Pindah'];
const VALID_GENDER = ['L', 'P'];
const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf'
];

/* ============================================================================
 * MENU SPREADSHEET & SETUP DATABASE
 * ============================================================================ */

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('E-KasKelas')
      .addItem('1. Setup Database (Inisialisasi 5 Sheet & Config)', 'setupDatabase')
      .addItem('2. Isi Data Demo SMA/SMK (Opsional)', 'seedDemoData')
      .addToUi();
  } catch (err) {
    // Abaikan di luar konteks UI Spreadsheet
  }
}

/**
 * Menginisialisasi struktur 5 sheet relasional, header, format teks,
 * config default, dan folder Drive nota secara idempotent.
 */
function setupDatabase() {
  return withScriptLock_(function () {
    const ss = getSpreadsheet_();
    const sheetsCreated = [];
    const sheetOrder = [
      SHEETS.CONFIG,
      SHEETS.SISWA,
      SHEETS.IURAN,
      SHEETS.KAS,
      SHEETS.AUDIT,
      SHEETS.ARSIP
    ];

    sheetOrder.forEach(function (sheetName) {
      let sheet = ss.getSheetByName(sheetName);
      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
        sheetsCreated.push(sheetName);
      }

      const headers = HEADERS[sheetName];
      const lastCol = headers.length;

      if (sheet.getLastRow() === 0) {
        sheet.getRange(1, 1, 1, lastCol).setValues([headers]);
      } else {
        const existingHeaders = sheet
          .getRange(1, 1, 1, lastCol)
          .getValues()[0]
          .map(function (v) {
            return String(v || '').trim();
          });
        const isBlank = existingHeaders.every(function (v) {
          return v === '';
        });
        if (isBlank) {
          sheet.getRange(1, 1, 1, lastCol).setValues([headers]);
        }
      }

      styleHeaderRow_(sheet, lastCol);
      applySheetFormats_(sheet, sheetName);
      protectSheetWarningOnly_(sheet, 'Database E-KasKelas (' + sheetName + ') — Edit lewat aplikasi');
    });

    const configSheet = ss.getSheetByName(SHEETS.CONFIG);
    const configRead = readConfigMap_(ss);
    const configAdded = [];

    DEFAULT_CONFIG.forEach(function (pair) {
      const key = pair[0];
      const val = pair[1];
      if (!Object.prototype.hasOwnProperty.call(configRead.map, key)) {
        appendRowWithTextFormat_(
          configSheet,
          [key, val],
          TEXT_COLUMN_INDICES[SHEETS.CONFIG]
        );
        configRead.map[key] = val;
        configRead.rowMap[key] = configSheet.getLastRow();
        configAdded.push(key);
      }
    });

    let folderId = String(configRead.map.drive_folder_id_nota || '').trim();
    let folderStatus = 'existing';

    if (!folderId) {
      try {
        const folderName = APP_NAME + ' - Bukti Nota';
        const existingFolders = DriveApp.getFoldersByName(folderName);
        const folder = existingFolders.hasNext()
          ? existingFolders.next()
          : DriveApp.createFolder(folderName);
        folderStatus = existingFolders.hasNext() ? 'reused' : 'created';
        folderId = folder.getId();
        setConfigValue_(ss, configRead.rowMap, 'drive_folder_id_nota', folderId);
      } catch (driveErr) {
        folderStatus = 'skipped_no_drive_permission';
      }
    }

    if (sheetsCreated.length > 0 || configAdded.length > 0) {
      appendAuditLog_(
        ss,
        'Sistem',
        'SETUP_DATABASE',
        SHEETS.CONFIG,
        null,
        {
          sheetsCreated: sheetsCreated,
          configAdded: configAdded,
          folderStatus: folderStatus
        },
        'Inisialisasi struktur database E-KasKelas'
      );
    }

    const result = {
      ok: true,
      spreadsheetId: ss.getId(),
      sheetsCreated: sheetsCreated,
      configAdded: configAdded,
      driveFolderId: folderId || null,
      folderStatus: folderStatus,
      timestamp: nowIso_()
    };

    try {
      SpreadsheetApp.getUi().alert(
        'Setup E-KasKelas Selesai',
        '5 tab database siap.\n' +
          'Sheet baru: ' +
          (sheetsCreated.length ? sheetsCreated.join(', ') : 'Sudah tersedia') +
          '\nConfig baru: ' +
          (configAdded.length ? configAdded.join(', ') : 'Lengkap') +
          '\nFolder Drive Nota: ' +
          (folderId || 'Belum diatur'),
        SpreadsheetApp.getUi().ButtonSet.OK
      );
    } catch (uiErr) {
      // Abaikan jika dijalankan headless
    }

    return result;
  });
}

/**
 * Mengisi data contoh jenjang SMA/SMK (hanya jika Master_Siswa masih kosong).
 */
function seedDemoData() {
  setupDatabase();

  return withScriptLock_(function () {
    const ss = getSpreadsheet_();
    const siswaSheet = ss.getSheetByName(SHEETS.SISWA);
    if (siswaSheet.getLastRow() > 1) {
      const msg =
        'Master_Siswa sudah memiliki data. Pengisian data demo dibatalkan.';
      try {
        SpreadsheetApp.getUi().alert('Info', msg, SpreadsheetApp.getUi().ButtonSet.OK);
      } catch (e) {}
      return { ok: false, error: msg, code: 'DATA_ALREADY_EXISTS' };
    }

    const now = nowIso_();
    const demoStudents = [
      ['SIS-001', '0084512001', 'Ahmad Fauzan Pratama', 'L', '081234567801', 'Aktif', 1, '', ''],
      ['SIS-002', '0084512002', 'Aulia Rahmawati', 'P', '081234567802', 'Aktif', 1, '', ''],
      ['SIS-003', '0084512003', 'Bagas Dwi Saputra', 'L', '081234567803', 'Aktif', 1, '', ''],
      ['SIS-004', '0084512004', 'Citra Kirana Dewi', 'P', '081234567804', 'Aktif', 1, '', ''],
      ['SIS-005', '0084512005', 'Dimas Anggara Putra', 'L', '081234567805', 'Aktif', 1, '', ''],
      ['SIS-006', '0084512006', 'Elisa Putri Maharani', 'P', '081234567806', 'Dispensasi', 1, '2026-08-01', ''],
      ['SIS-007', '0084512007', 'Farhan Ramadhan', 'L', '081234567807', 'Aktif', 6, '', ''],
      ['SIS-008', '0084512008', 'Gita Permata Sari', 'P', '081234567808', 'Aktif', 1, '', ''],
      ['SIS-009', '0084512009', 'Hafiz Maulana', 'L', '081234567809', 'Pindah', 1, '2026-09-15', ''],
      ['SIS-010', '0084512010', 'Intan Nuraini', 'P', '081234567810', 'Aktif', 1, '', '']
    ];
    batchAppendWithTextFormat_(siswaSheet, demoStudents, TEXT_COLUMN_INDICES[SHEETS.SISWA]);

    const iuranSheet = ss.getSheetByName(SHEETS.IURAN);
    const demoIuran = [
      ['TRX-00001', '2026-10-19', 'SIS-001', 40000, 'Transfer-QRIS', 'Pelunasan 8 minggu', 'Bendahara (Nadia Kusuma)', now],
      ['TRX-00002', '2026-10-20', 'SIS-002', 40000, 'Tunai', 'Bayar penuh 8 minggu', 'Bendahara (Nadia Kusuma)', now],
      ['TRX-00003', '2026-10-21', 'SIS-003', 20000, 'Tunai', 'Iuran minggu 1-4', 'Bendahara (Nadia Kusuma)', now],
      ['TRX-00004', '2026-11-02', 'SIS-003', 17000, 'Tunai', 'Cicilan minggu 5-8', 'Bendahara (Nadia Kusuma)', now],
      ['TRX-00005', '2026-11-05', 'SIS-004', 25000, 'Transfer-QRIS', 'Iuran 5 minggu', 'Bendahara (Nadia Kusuma)', now],
      ['TRX-00006', '2026-11-10', 'SIS-005', 10000, 'Tunai', 'Iuran 2 minggu awal', 'Bendahara (Nadia Kusuma)', now],
      ['TRX-00007', '2026-11-18', 'SIS-007', 15000, 'Transfer-QRIS', 'Siswa masuk minggu ke-6 (lunas 3 minggu)', 'Bendahara (Nadia Kusuma)', now],
      ['TRX-00008', '2026-11-25', 'SIS-008', 35000, 'Tunai', 'Iuran 7 minggu', 'Bendahara (Nadia Kusuma)', now],
      ['TRX-00009', '2026-12-01', 'SIS-009', 10000, 'Tunai', 'Iuran sebelum pindah', 'Bendahara (Nadia Kusuma)', now],
      ['TRX-00010', '2026-12-03', 'SIS-010', 38000, 'Transfer-QRIS', 'Cicilan menuju minggu 8', 'Bendahara (Nadia Kusuma)', now]
    ];
    batchAppendWithTextFormat_(iuranSheet, demoIuran, TEXT_COLUMN_INDICES[SHEETS.IURAN]);

    const kasSheet = ss.getSheetByName(SHEETS.KAS);
    const demoKas = [
      ['KAS-00001', '2026-10-25', 'Pengeluaran', 'Kebersihan', 'Pembelian sapu, pel, dan tempat sampah kelas', 68000, 'Tunai', '', 'Disetujui', 'Nota sesuai dan disetujui', 'Bendahara (Nadia Kusuma)', now],
      ['KAS-00002', '2026-11-12', 'Pengeluaran', 'Perlengkapan Kelas', 'Spidol papan tulis 1 box & penghapus magnetik', 45000, 'Transfer-QRIS', '', 'Disetujui', 'Verifikasi bukti transfer sesuai', 'Bendahara (Nadia Kusuma)', now],
      ['KAS-00003', '2026-11-28', 'Pemasukan Lain', 'Sumbangan / Donasi', 'Kontribusi kegiatan classmeeting semester ganjil', 75000, 'Transfer-QRIS', '', 'Disetujui', '-', 'Bendahara (Nadia Kusuma)', now],
      ['KAS-00004', '2026-12-10', 'Pengeluaran', 'Fotokopi & ATK', 'Fotokopi modul latihan ujian akhir semester', 32000, 'Tunai', '', 'Pending', '', 'Bendahara (Nadia Kusuma)', now]
    ];
    batchAppendWithTextFormat_(kasSheet, demoKas, TEXT_COLUMN_INDICES[SHEETS.KAS]);

    appendAuditLog_(
      ss,
      'Sistem',
      'SEED_DEMO',
      SHEETS.SISWA,
      null,
      { students: demoStudents.length, iuran: demoIuran.length, kas: demoKas.length },
      'Pengisian data demo SMA/SMK'
    );

    try {
      SpreadsheetApp.getUi().alert(
        'Data Demo Berhasil Diisi',
        '10 siswa, 10 transaksi iuran, dan 4 transaksi buku kas contoh telah ditambahkan.',
        SpreadsheetApp.getUi().ButtonSet.OK
      );
    } catch (e) {}

    return { ok: true, seeded: true };
  });
}

/* ============================================================================
 * HTTP ROUTER: doGet & doPost (MODE PRIVAT / LOGIN-ONLY)
 * ============================================================================ */

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = String(params.action || 'ping').trim();

    if (action === 'ping') {
      return jsonResponse_({
        ok: true,
        data: {
          app: APP_NAME,
          mode: 'private-login-only',
          status: 'ready',
          serverTime: nowIso_()
        }
      });
    }

    return jsonResponse_({
      ok: false,
      code: 'AUTH_REQUIRED',
      error: 'Aplikasi bersifat privat. Silakan masuk menggunakan PIN pengurus melalui POST.'
    });
  } catch (err) {
    return errorToResponse_(err);
  }
}

function doPost(e) {
  try {
    const body = parsePostBody_(e);
    const action = String(body.action || '').trim();
    const payload = body.payload || {};
    const pin = String(body.pin || payload.pin || '').trim();
    const token = String(body.token || payload.token || '').trim();

    if (!action) {
      throw createAppError_('BAD_REQUEST', 'Parameter action wajib diisi.');
    }

    if (action === 'ping') {
      return jsonResponse_({
        ok: true,
        data: { app: APP_NAME, mode: 'private-login-only', status: 'ready', serverTime: nowIso_() }
      });
    }

    if (action === 'logout') {
      revokeSessionToken_(token);
      return jsonResponse_({ ok: true, data: { loggedOut: true } });
    }

    const ss = getSpreadsheet_();
    ensureDatabaseReady_(ss);

    const configRead = readConfigMap_(ss);

    if (action === 'requestPasswordReset') {
      return jsonResponse_({ ok: true, data: handleRequestPasswordReset_(ss, configRead.map, payload) });
    }

    if (action === 'confirmPasswordReset') {
      return jsonResponse_({ ok: true, data: handleConfirmPasswordReset_(ss, configRead, payload) });
    }

    if (action === 'login') {
      const auth = authenticatePinWithRateLimit_(ss, configRead.map, pin);
      const expectedRole = String(payload.expectedRole || body.expectedRole || '').trim();
      const expectedSubRole = String(payload.expectedSubRole || body.expectedSubRole || '').trim();
      if (expectedRole && auth.role !== expectedRole) {
        throw createAppError_(
          'ROLE_MISMATCH',
          'Password / PIN tersebut tidak terdaftar untuk akun ' +
            expectedRole +
            '. Pastikan pilihan akun sudah sesuai.'
        );
      }
      if (expectedSubRole && auth.subRole !== expectedSubRole) {
        if (expectedSubRole === 'Bendahara 2' && !String(configRead.map.pin_bendahara_2 || '').trim()) {
          throw createAppError_(
            'ROLE_MISMATCH',
            'Password Bendahara 2 belum diatur. Masuk terlebih dahulu sebagai Bendahara Kelas atau Wali Kelas untuk mengatur profil & PIN Bendahara 2.'
          );
        }
        throw createAppError_(
          'ROLE_MISMATCH',
          'Password tersebut tidak cocok untuk akun ' + expectedSubRole + '.'
        );
      }

      // Sinkronkan Sekolah/Semester/Tahun Ajaran secara aman agar tidak menimpa periode buku yang sudah berjalan
      const loginSekolah = String(payload.namaSekolah || '').trim();
      const loginSemester = String(payload.semester || '').trim();
      const loginTahun = String(payload.tahunAjaran || '').trim();
      const iuranRows = Math.max(0, ss.getSheetByName(SHEETS.IURAN).getLastRow() - 1);
      const kasRows = Math.max(0, ss.getSheetByName(SHEETS.KAS).getLastRow() - 1);
      const hasTransactions = iuranRows > 0 || kasRows > 0;
      let periodWarning = '';

      if (!hasTransactions) {
        if (
          (loginSekolah && loginSekolah !== configRead.map.nama_sekolah) ||
          ((loginSemester === 'Ganjil' || loginSemester === 'Genap') && loginSemester !== configRead.map.semester) ||
          (loginTahun && loginTahun !== configRead.map.tahun_ajaran)
        ) {
          withScriptLock_(function () {
            const freshCfg = readConfigMap_(ss);
            if (loginSekolah && loginSekolah !== freshCfg.map.nama_sekolah) {
              setConfigValue_(ss, freshCfg.rowMap, 'nama_sekolah', loginSekolah);
            }
            if ((loginSemester === 'Ganjil' || loginSemester === 'Genap') && loginSemester !== freshCfg.map.semester) {
              setConfigValue_(ss, freshCfg.rowMap, 'semester', loginSemester);
            }
            if (loginTahun && loginTahun !== freshCfg.map.tahun_ajaran) {
              setConfigValue_(ss, freshCfg.rowMap, 'tahun_ajaran', loginTahun);
            }
          });
        }
      } else {
        const activeSem = String(configRead.map.semester || 'Ganjil').trim();
        const activeYear = String(configRead.map.tahun_ajaran || '').trim();
        if (
          loginSekolah &&
          loginSekolah !== configRead.map.nama_sekolah &&
          (!configRead.map.nama_sekolah || configRead.map.nama_sekolah === 'Kelas Anda')
        ) {
          withScriptLock_(function () {
            const freshCfg = readConfigMap_(ss);
            setConfigValue_(ss, freshCfg.rowMap, 'nama_sekolah', loginSekolah);
          });
        }
        const diffSem = (loginSemester === 'Ganjil' || loginSemester === 'Genap') && loginSemester !== activeSem;
        const diffYear = Boolean(loginTahun && activeYear && loginTahun !== activeYear);
        if (diffSem || diffYear) {
          periodWarning =
            'Buku kas aktif di Google Sheets saat ini berjalan pada Semester ' +
            activeSem +
            ' (' +
            (activeYear || '-') +
            '). Data aktif tetap ditampilkan agar transaksi tidak tertukar; lihat Arsip di menu Laporan atau gunakan Tutup Buku untuk ganti periode.';
        }
      }

      const sessionToken = issueSessionToken_(auth);
      return jsonResponse_({
        ok: true,
        data: {
          role: auth.role,
          actorLabel: auth.actorLabel,
          subRole: auth.subRole || auth.role,
          sessionToken: sessionToken,
          periodWarning: periodWarning,
          adminData: buildAdminData_(ss, auth)
        }
      });
    }

    const auth = authenticateRequest_(ss, configRead.map, pin, token);

    if (action === 'getAdminData') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({
        ok: true,
        data: buildAdminData_(ss, auth)
      });
    }

    // Manajemen Master Siswa (Bendahara maupun Wali Kelas dapat mengelola data siswa)
    if (action === 'createSiswa') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleCreateSiswa_(ss, auth, payload) });
    }
    if (action === 'updateSiswa') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleUpdateSiswa_(ss, auth, payload) });
    }
    if (action === 'deleteSiswa') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleDeleteSiswa_(ss, auth, payload) });
    }
    if (action === 'restoreSiswa') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleRestoreSiswa_(ss, auth, payload) });
    }
    if (action === 'bulkImportSiswa') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleBulkImportSiswa_(ss, auth, payload) });
    }

    // Aksi Operasional Kas Bendahara (Maker)
    if (action === 'createIuran') {
      requireRole_(auth, ['Bendahara']);
      return jsonResponse_({ ok: true, data: handleCreateIuran_(ss, auth, payload) });
    }
    if (action === 'batchCreateIuran') {
      requireRole_(auth, ['Bendahara']);
      return jsonResponse_({ ok: true, data: handleBatchCreateIuran_(ss, auth, payload) });
    }
    if (action === 'updateIuran') {
      requireRole_(auth, ['Bendahara']);
      return jsonResponse_({ ok: true, data: handleUpdateIuran_(ss, auth, payload) });
    }
    if (action === 'deleteIuran') {
      requireRole_(auth, ['Bendahara']);
      return jsonResponse_({ ok: true, data: handleDeleteIuran_(ss, auth, payload) });
    }
    if (action === 'uploadNota') {
      requireRole_(auth, ['Bendahara']);
      return jsonResponse_({ ok: true, data: handleUploadNota_(ss, payload) });
    }
    if (action === 'createKas') {
      requireRole_(auth, ['Bendahara']);
      return jsonResponse_({ ok: true, data: handleCreateKas_(ss, auth, payload) });
    }
    if (action === 'updateKas') {
      requireRole_(auth, ['Bendahara']);
      return jsonResponse_({ ok: true, data: handleUpdateKas_(ss, auth, payload) });
    }
    if (action === 'deleteKas') {
      requireRole_(auth, ['Bendahara']);
      return jsonResponse_({ ok: true, data: handleDeleteKas_(ss, auth, payload) });
    }
    if (action === 'incrementMingguAktif') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleIncrementMingguAktif_(ss, auth, payload) });
    }
    if (action === 'updateConfig') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleUpdateConfig_(ss, auth, payload) });
    }
    if (action === 'saveCashOpname') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleSaveCashOpname_(ss, auth, payload) });
    }
    if (action === 'savePatunganProgram') {
      requireRole_(auth, ['Bendahara', 'Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleSavePatunganProgram_(ss, auth, payload) });
    }

    // Aksi Khusus Wali Kelas (Auditor / Governance)
    if (action === 'auditKas') {
      requireRole_(auth, ['Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleAuditKas_(ss, auth, payload) });
    }
    if (action === 'reopenKas') {
      requireRole_(auth, ['Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleReopenKas_(ss, auth, payload) });
    }
    if (action === 'updateSecurityPins') {
      requireRole_(auth, ['Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleWaliUpdatePins_(ss, auth, payload) });
    }
    if (action === 'closeSemesterBook') {
      requireRole_(auth, ['Wali Kelas']);
      return jsonResponse_({ ok: true, data: handleCloseSemesterBook_(ss, auth, payload) });
    }

    throw createAppError_('UNKNOWN_ACTION', 'Aksi tidak dikenal: ' + action);
  } catch (err) {
    return errorToResponse_(err);
  }
}

/* ============================================================================
 * HANDLER MUTASI DATA (DENGAN LOCKSERVICE & AUDIT LOG)
 * ============================================================================ */

function handleCreateSiswa_(ss, auth, payload) {
  return withScriptLock_(function () {
    const namaLengkap = requireNonEmptyString_(payload.namaLengkap, 'Nama lengkap siswa');
    const nisn = normalizeDigitsString_(payload.nisn);
    if (!nisn || nisn.length < 4) {
      throw createAppError_('VALIDATION_ERROR', 'NISN wajib diisi minimal 4 digit.');
    }

    const gender = String(payload.gender || 'L').trim().toUpperCase();
    if (VALID_GENDER.indexOf(gender) === -1) {
      throw createAppError_('VALIDATION_ERROR', 'Gender harus L atau P.');
    }

    const status = String(payload.status || 'Aktif').trim();
    if (VALID_STATUS_SISWA.indexOf(status) === -1) {
      throw createAppError_('VALIDATION_ERROR', 'Status siswa tidak valid.');
    }

    const mingguMulai = Math.max(1, parsePositiveNumber_(payload.mingguMulai || 1, 'Minggu mulai'));
    const noWa = normalizeWaNumber_(payload.noWa);
    const tglNonaktif =
      status === 'Aktif' ? '' : normalizeDateInput_(payload.tglNonaktif || todayDate_());

    const sheet = ss.getSheetByName(SHEETS.SISWA);
    const rows = readSheetObjects_(sheet, ['tglNonaktif'], ['deletedAt']);

    const duplicateNisn = rows.some(function (r) {
      return !r.deletedAt && String(r.nisn).trim() === nisn;
    });
    if (duplicateNisn) {
      throw createAppError_('DUPLICATE_NISN', 'Siswa aktif dengan NISN ' + nisn + ' sudah terdaftar.');
    }

    // Jika NISN sama dengan siswa yang pernah soft-delete, pulihkan ID lamanya agar riwayat iuran tidak putus
    const deletedSameNisn = rows.find(function (r) {
      return Boolean(r.deletedAt) && String(r.nisn).trim() === nisn;
    });
    if (deletedSameNisn) {
      const restoredRow = [
        deletedSameNisn.studentId,
        nisn,
        namaLengkap,
        gender,
        noWa,
        status,
        mingguMulai,
        tglNonaktif,
        ''
      ];
      updateRowWithTextFormat_(
        sheet,
        deletedSameNisn._rowIndex,
        restoredRow,
        TEXT_COLUMN_INDICES[SHEETS.SISWA]
      );
      const restoredObj = rowToObject_(HEADERS[SHEETS.SISWA], restoredRow);
      appendAuditLog_(
        ss,
        auth.actorLabel,
        'RESTORE_SISWA',
        SHEETS.SISWA,
        stripInternalFields_(deletedSameNisn),
        restoredObj,
        'Pemulihan otomatis siswa terhapus dengan NISN yang sama'
      );
      return {
        student: restoredObj,
        restored: true,
        adminData: buildAdminData_(ss, auth)
      };
    }

    const studentId = generateNextId_(rows, 'studentId', 'SIS', 3);
    const newRow = [
      studentId,
      nisn,
      namaLengkap,
      gender,
      noWa,
      status,
      mingguMulai,
      tglNonaktif,
      ''
    ];

    appendRowWithTextFormat_(sheet, newRow, TEXT_COLUMN_INDICES[SHEETS.SISWA]);

    const createdObj = rowToObject_(HEADERS[SHEETS.SISWA], newRow);
    appendAuditLog_(
      ss,
      auth.actorLabel,
      'CREATE',
      SHEETS.SISWA,
      null,
      createdObj,
      String(payload.alasan || 'Penambahan data siswa baru').trim()
    );

    return {
      student: createdObj,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleUpdateSiswa_(ss, auth, payload) {
  return withScriptLock_(function () {
    const studentId = requireNonEmptyString_(payload.studentId, 'studentId');
    const sheet = ss.getSheetByName(SHEETS.SISWA);
    const rows = readSheetObjects_(sheet, ['tglNonaktif'], ['deletedAt']);
    const existing = findRowByKey_(rows, 'studentId', studentId);

    if (!existing || existing.deletedAt) {
      throw createAppError_('NOT_FOUND', 'Siswa ' + studentId + ' tidak ditemukan.');
    }

    const namaLengkap =
      payload.namaLengkap !== undefined
        ? requireNonEmptyString_(payload.namaLengkap, 'Nama lengkap siswa')
        : existing.namaLengkap;
    const nisn =
      payload.nisn !== undefined ? normalizeDigitsString_(payload.nisn) : existing.nisn;
    if (!nisn || nisn.length < 4) {
      throw createAppError_('VALIDATION_ERROR', 'NISN wajib diisi minimal 4 digit.');
    }

    const duplicateNisn = rows.some(function (r) {
      return !r.deletedAt && r.studentId !== studentId && String(r.nisn).trim() === nisn;
    });
    if (duplicateNisn) {
      throw createAppError_('DUPLICATE_NISN', 'NISN ' + nisn + ' sudah digunakan siswa lain.');
    }

    const gender =
      payload.gender !== undefined
        ? String(payload.gender).trim().toUpperCase()
        : existing.gender;
    if (VALID_GENDER.indexOf(gender) === -1) {
      throw createAppError_('VALIDATION_ERROR', 'Gender harus L atau P.');
    }

    const status =
      payload.status !== undefined ? String(payload.status).trim() : existing.status;
    if (VALID_STATUS_SISWA.indexOf(status) === -1) {
      throw createAppError_('VALIDATION_ERROR', 'Status siswa tidak valid.');
    }

    const mingguMulai =
      payload.mingguMulai !== undefined
        ? Math.max(1, parsePositiveNumber_(payload.mingguMulai, 'Minggu mulai'))
        : Math.max(1, Number(existing.mingguMulai) || 1);

    const noWa =
      payload.noWa !== undefined ? normalizeWaNumber_(payload.noWa) : existing.noWa;

    let tglNonaktif = existing.tglNonaktif || '';
    if (status === 'Aktif') {
      tglNonaktif = '';
    } else if (payload.tglNonaktif !== undefined) {
      tglNonaktif = normalizeDateInput_(payload.tglNonaktif);
    } else if (!tglNonaktif) {
      tglNonaktif = todayDate_();
    }

    const updatedValues = [
      studentId,
      nisn,
      namaLengkap,
      gender,
      noWa,
      status,
      mingguMulai,
      tglNonaktif,
      ''
    ];

    updateRowWithTextFormat_(
      sheet,
      existing._rowIndex,
      updatedValues,
      TEXT_COLUMN_INDICES[SHEETS.SISWA]
    );

    const oldClean = stripInternalFields_(existing);
    const newClean = rowToObject_(HEADERS[SHEETS.SISWA], updatedValues);

    appendAuditLog_(
      ss,
      auth.actorLabel,
      'UPDATE',
      SHEETS.SISWA,
      oldClean,
      newClean,
      String(payload.alasan || 'Pembaruan data siswa').trim()
    );

    return {
      student: newClean,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleDeleteSiswa_(ss, auth, payload) {
  return withScriptLock_(function () {
    const studentId = requireNonEmptyString_(payload.studentId, 'studentId');
    const alasan = requireNonEmptyString_(payload.alasan, 'Alasan penghapusan siswa');

    const sheet = ss.getSheetByName(SHEETS.SISWA);
    const rows = readSheetObjects_(sheet, ['tglNonaktif'], ['deletedAt']);
    const existing = findRowByKey_(rows, 'studentId', studentId);

    if (!existing || existing.deletedAt) {
      throw createAppError_('NOT_FOUND', 'Siswa ' + studentId + ' tidak ditemukan.');
    }

    const deletedAt = nowIso_();
    const updatedValues = [
      existing.studentId,
      existing.nisn,
      existing.namaLengkap,
      existing.gender,
      existing.noWa,
      existing.status,
      Math.max(1, Number(existing.mingguMulai) || 1),
      existing.tglNonaktif || '',
      deletedAt
    ];

    updateRowWithTextFormat_(
      sheet,
      existing._rowIndex,
      updatedValues,
      TEXT_COLUMN_INDICES[SHEETS.SISWA]
    );

    appendAuditLog_(
      ss,
      auth.actorLabel,
      'SOFT_DELETE',
      SHEETS.SISWA,
      stripInternalFields_(existing),
      rowToObject_(HEADERS[SHEETS.SISWA], updatedValues),
      alasan
    );

    return {
      deletedId: studentId,
      deletedAt: deletedAt,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleRestoreSiswa_(ss, auth, payload) {
  return withScriptLock_(function () {
    const studentId = requireNonEmptyString_(payload.studentId, 'studentId');
    const sheet = ss.getSheetByName(SHEETS.SISWA);
    const rows = readSheetObjects_(sheet, ['tglNonaktif'], ['deletedAt']);
    const existing = findRowByKey_(rows, 'studentId', studentId);

    if (!existing) {
      throw createAppError_('NOT_FOUND', 'Siswa ' + studentId + ' tidak ditemukan di arsip.');
    }
    if (!existing.deletedAt) {
      throw createAppError_('VALIDATION_ERROR', 'Siswa ' + studentId + ' sudah berstatus aktif.');
    }

    const updatedValues = [
      existing.studentId,
      existing.nisn,
      existing.namaLengkap,
      existing.gender,
      existing.noWa,
      existing.status || 'Aktif',
      Math.max(1, Number(existing.mingguMulai) || 1),
      existing.tglNonaktif || '',
      ''
    ];

    updateRowWithTextFormat_(
      sheet,
      existing._rowIndex,
      updatedValues,
      TEXT_COLUMN_INDICES[SHEETS.SISWA]
    );

    const restoredObj = rowToObject_(HEADERS[SHEETS.SISWA], updatedValues);
    appendAuditLog_(
      ss,
      auth.actorLabel,
      'RESTORE_SISWA',
      SHEETS.SISWA,
      stripInternalFields_(existing),
      restoredObj,
      String(payload.alasan || 'Pemulihan data siswa dari arsip terhapus').trim()
    );

    return {
      student: restoredObj,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleBulkImportSiswa_(ss, auth, payload) {
  return withScriptLock_(function () {
    const items = payload.students;
    if (!Array.isArray(items) || items.length === 0) {
      throw createAppError_('VALIDATION_ERROR', 'Daftar siswa yang diimpor kosong.');
    }

    const sheet = ss.getSheetByName(SHEETS.SISWA);
    const existingRows = readSheetObjects_(sheet, ['tglNonaktif'], ['deletedAt']);
    const activeNisnSet = {};
    existingRows.forEach(function (r) {
      if (!r.deletedAt && r.nisn) {
        activeNisnSet[String(r.nisn).trim()] = true;
      }
    });

    let nextNum = extractMaxIdNumber_(existingRows, 'studentId', 'SIS');
    const toAppend = [];
    const skipped = [];

    items.forEach(function (item, idx) {
      const nama = String(item.namaLengkap || '').trim();
      const nisn = normalizeDigitsString_(item.nisn);
      if (!nama || !nisn || nisn.length < 4) {
        skipped.push({ index: idx, reason: 'Nama atau NISN tidak valid' });
        return;
      }
      if (activeNisnSet[nisn]) {
        skipped.push({ index: idx, nisn: nisn, reason: 'NISN sudah terdaftar' });
        return;
      }

      nextNum += 1;
      const studentId = 'SIS-' + padNumber_(nextNum, 3);
      const rawGender = String(item.gender || 'L').trim().toUpperCase();
      const gender = VALID_GENDER.indexOf(rawGender) !== -1 ? rawGender : 'L';
      const rawStatus = String(item.status || 'Aktif').trim();
      const status = VALID_STATUS_SISWA.indexOf(rawStatus) !== -1 ? rawStatus : 'Aktif';
      const mingguMulai = Math.max(1, parseInt(item.mingguMulai, 10) || 1);
      const noWa = normalizeWaNumber_(item.noWa || '');
      const tglNonaktif = status === 'Aktif' ? '' : todayDate_();

      activeNisnSet[nisn] = true;
      toAppend.push([
        studentId,
        nisn,
        nama,
        gender,
        noWa,
        status,
        mingguMulai,
        tglNonaktif,
        ''
      ]);
    });

    if (toAppend.length > 0) {
      batchAppendWithTextFormat_(sheet, toAppend, TEXT_COLUMN_INDICES[SHEETS.SISWA]);
      appendAuditLog_(
        ss,
        auth.actorLabel,
        'BULK_IMPORT',
        SHEETS.SISWA,
        null,
        { importedCount: toAppend.length, skippedCount: skipped.length },
        String(payload.alasan || 'Impor massal data siswa').trim()
      );
    }

    return {
      importedCount: toAppend.length,
      skipped: skipped,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleCreateIuran_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const studentId = requireNonEmptyString_(payload.studentId, 'studentId');
    const nominalBayar = parsePositiveNumber_(payload.nominalBayar, 'Nominal bayar');
    const metode = String(payload.metode || '').trim();
    if (VALID_METODE.indexOf(metode) === -1) {
      throw createAppError_('VALIDATION_ERROR', 'Metode pembayaran harus Tunai atau Transfer-QRIS.');
    }

    const tanggal = normalizeDateInput_(payload.tanggal || todayDate_());
    assertNotPeriodLocked_(configRead.map, auth, tanggal, 'Tanggal transaksi iuran');
    const keterangan = String(payload.keterangan || '').trim();

    const siswaSheet = ss.getSheetByName(SHEETS.SISWA);
    const siswaRows = readSheetObjects_(siswaSheet, ['tglNonaktif'], ['deletedAt']);
    const student = findRowByKey_(siswaRows, 'studentId', studentId);
    if (!student || student.deletedAt) {
      throw createAppError_('NOT_FOUND', 'Siswa ' + studentId + ' tidak ditemukan.');
    }

    const iuranSheet = ss.getSheetByName(SHEETS.IURAN);
    const iuranRows = readSheetObjects_(iuranSheet, ['tanggal'], ['createdAt']);
    const trxId = generateNextId_(iuranRows, 'trxId', 'TRX', 5);
    const createdAt = nowIso_();

    const newRow = [
      trxId,
      tanggal,
      studentId,
      nominalBayar,
      metode,
      keterangan,
      auth.actorLabel,
      createdAt
    ];

    appendRowWithTextFormat_(iuranSheet, newRow, TEXT_COLUMN_INDICES[SHEETS.IURAN]);

    const createdObj = rowToObject_(HEADERS[SHEETS.IURAN], newRow);
    appendAuditLog_(
      ss,
      auth.actorLabel,
      'CREATE',
      SHEETS.IURAN,
      null,
      createdObj,
      'Catat iuran siswa ' + student.namaLengkap + ' (' + studentId + ')'
    );

    return {
      transaction: createdObj,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleBatchCreateIuran_(ss, auth, payload) {
  return withScriptLock_(function () {
    const items = payload.items;
    if (!Array.isArray(items) || items.length === 0) {
      throw createAppError_('VALIDATION_ERROR', 'Daftar centang iuran yang akan disimpan kosong.');
    }

    const configRead = readConfigMap_(ss);
    const siswaSheet = ss.getSheetByName(SHEETS.SISWA);
    const siswaRows = readSheetObjects_(siswaSheet, ['tglNonaktif'], ['deletedAt']);
    const activeStudentMap = {};
    siswaRows.forEach(function (s) {
      if (!s.deletedAt) activeStudentMap[String(s.studentId).trim()] = s;
    });

    const iuranSheet = ss.getSheetByName(SHEETS.IURAN);
    const iuranRows = readSheetObjects_(iuranSheet, ['tanggal'], ['createdAt']);
    let nextNum = extractMaxIdNumber_(iuranRows, 'trxId', 'TRX');
    const createdAt = nowIso_();
    const toAppend = [];
    let totalNominal = 0;

    items.forEach(function (item) {
      const studentId = requireNonEmptyString_(item.studentId, 'studentId');
      if (!activeStudentMap[studentId]) {
        throw createAppError_('NOT_FOUND', 'Siswa ' + studentId + ' tidak ditemukan.');
      }
      const nominalBayar = parsePositiveNumber_(item.nominalBayar, 'Nominal bayar');
      const metode = String(item.metode || payload.metode || 'Tunai').trim();
      if (VALID_METODE.indexOf(metode) === -1) {
        throw createAppError_('VALIDATION_ERROR', 'Metode pembayaran harus Tunai atau Transfer-QRIS.');
      }
      const tanggal = normalizeDateInput_(item.tanggal || payload.tanggal || todayDate_());
      assertNotPeriodLocked_(configRead.map, auth, tanggal, 'Tanggal centang iuran');
      const keterangan = String(item.keterangan || 'Centang kas mingguan').trim();

      nextNum += 1;
      const trxId = 'TRX-' + padNumber_(nextNum, 5);
      totalNominal += nominalBayar;
      toAppend.push([
        trxId,
        tanggal,
        studentId,
        nominalBayar,
        metode,
        keterangan,
        auth.actorLabel,
        createdAt
      ]);
    });

    batchAppendWithTextFormat_(iuranSheet, toAppend, TEXT_COLUMN_INDICES[SHEETS.IURAN]);
    appendAuditLog_(
      ss,
      auth.actorLabel,
      'BATCH_CREATE_IURAN',
      SHEETS.IURAN,
      null,
      { count: toAppend.length, totalNominal: totalNominal },
      String(payload.alasan || 'Simpan centang kas mingguan (' + toAppend.length + ' siswa)').trim()
    );

    return {
      savedCount: toAppend.length,
      totalNominal: totalNominal,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleUpdateIuran_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const trxId = requireNonEmptyString_(payload.trxId, 'trxId');
    const alasan = requireNonEmptyString_(payload.alasan, 'Alasan koreksi iuran');

    const iuranSheet = ss.getSheetByName(SHEETS.IURAN);
    const rows = readSheetObjects_(iuranSheet, ['tanggal'], ['createdAt']);
    const existing = findRowByKey_(rows, 'trxId', trxId);
    if (!existing) {
      throw createAppError_('NOT_FOUND', 'Transaksi iuran ' + trxId + ' tidak ditemukan.');
    }
    assertNotPeriodLocked_(configRead.map, auth, existing.tanggal, 'Transaksi iuran periode terkunci');

    const tanggal =
      payload.tanggal !== undefined
        ? normalizeDateInput_(payload.tanggal)
        : existing.tanggal;
    const nominalBayar =
      payload.nominalBayar !== undefined
        ? parsePositiveNumber_(payload.nominalBayar, 'Nominal bayar')
        : Number(existing.nominalBayar);
    const metode =
      payload.metode !== undefined ? String(payload.metode).trim() : existing.metode;
    if (VALID_METODE.indexOf(metode) === -1) {
      throw createAppError_('VALIDATION_ERROR', 'Metode pembayaran tidak valid.');
    }

    const keterangan =
      payload.keterangan !== undefined
        ? String(payload.keterangan).trim()
        : existing.keterangan;

    const updatedValues = [
      existing.trxId,
      tanggal,
      existing.studentId,
      nominalBayar,
      metode,
      keterangan,
      existing.dicatatOleh,
      existing.createdAt
    ];

    updateRowWithTextFormat_(
      iuranSheet,
      existing._rowIndex,
      updatedValues,
      TEXT_COLUMN_INDICES[SHEETS.IURAN]
    );

    const updatedObj = rowToObject_(HEADERS[SHEETS.IURAN], updatedValues);
    appendAuditLog_(
      ss,
      auth.actorLabel,
      'UPDATE',
      SHEETS.IURAN,
      stripInternalFields_(existing),
      updatedObj,
      alasan
    );

    return {
      transaction: updatedObj,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleDeleteIuran_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const trxId = requireNonEmptyString_(payload.trxId, 'trxId');
    const alasan = requireNonEmptyString_(payload.alasan, 'Alasan penghapusan transaksi');

    const iuranSheet = ss.getSheetByName(SHEETS.IURAN);
    const rows = readSheetObjects_(iuranSheet, ['tanggal'], ['createdAt']);
    const existing = findRowByKey_(rows, 'trxId', trxId);
    if (!existing) {
      throw createAppError_('NOT_FOUND', 'Transaksi iuran ' + trxId + ' tidak ditemukan.');
    }
    assertNotPeriodLocked_(configRead.map, auth, existing.tanggal, 'Transaksi iuran periode terkunci');

    const oldData = stripInternalFields_(existing);
    iuranSheet.deleteRow(existing._rowIndex);

    appendAuditLog_(ss, auth.actorLabel, 'DELETE', SHEETS.IURAN, oldData, null, alasan);

    return {
      deletedId: trxId,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleUploadNota_(ss, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const notaFile = payload.notaFile || payload;
    return uploadReceiptToDrive_(
      ss,
      configRead.map,
      configRead.rowMap,
      notaFile,
      String(payload.prefix || 'NOTA').trim()
    );
  });
}

function handleCreateKas_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const jenis = String(payload.jenis || '').trim();
    if (VALID_JENIS_KAS.indexOf(jenis) === -1) {
      throw createAppError_(
        'VALIDATION_ERROR',
        'Jenis transaksi kas harus Pemasukan Lain, Pengeluaran, atau Mutasi Kas.'
      );
    }

    const kategori = requireNonEmptyString_(payload.kategori, 'Kategori');
    const uraian = requireNonEmptyString_(payload.uraian, 'Uraian transaksi');
    const nominal = parsePositiveNumber_(payload.nominal, 'Nominal');
    const metode = String(payload.metode || '').trim();
    if (VALID_METODE.indexOf(metode) === -1) {
      throw createAppError_('VALIDATION_ERROR', 'Metode pembayaran harus Tunai atau Transfer-QRIS.');
    }

    const tanggal = normalizeDateInput_(payload.tanggal || todayDate_());
    assertNotPeriodLocked_(configRead.map, auth, tanggal, 'Tanggal transaksi buku kas');

    const isRencana =
      jenis === 'Pengeluaran' &&
      (payload.isRencana === true || String(payload.statusAudit || '').trim() === 'Rencana');

    const kasSheet = ss.getSheetByName(SHEETS.KAS);
    const kasRows = readSheetObjects_(kasSheet, ['tanggal'], ['createdAt']);
    const iuranRows = readSheetObjects_(ss.getSheetByName(SHEETS.IURAN), ['tanggal'], ['createdAt']);

    // Cegah saldo dompet minus pada pengeluaran riil & mutasi antar-dompet (kecuali ditandai dana talangan)
    if (
      (jenis === 'Pengeluaran' && !isRencana && !payload.izinkanDanaTalangan) ||
      jenis === 'Mutasi Kas'
    ) {
      assertSufficientWalletBalance_(
        configRead.map,
        iuranRows,
        kasRows,
        metode,
        nominal,
        null
      );
    }

    const kasId = generateNextId_(kasRows, 'kasId', 'KAS', 5);

    let linkFotoNota = normalizeOptionalHttpUrl_(payload.linkFotoNota);
    if (payload.notaFile && payload.notaFile.base64) {
      const uploaded = uploadReceiptToDrive_(
        ss,
        configRead.map,
        configRead.rowMap,
        payload.notaFile,
        kasId
      );
      linkFotoNota = uploaded.fileUrl;
    }

    const statusAudit = isRencana
      ? 'Rencana'
      : jenis === 'Pengeluaran'
        ? 'Pending'
        : 'Disetujui';
    const catatanAudit = isRencana
      ? 'Pengajuan rencana belanja menunggu izin Wali Kelas'
      : jenis === 'Pengeluaran'
        ? ''
        : '-';
    const createdAt = nowIso_();

    const newRow = [
      kasId,
      tanggal,
      jenis,
      kategori,
      uraian,
      nominal,
      metode,
      linkFotoNota,
      statusAudit,
      catatanAudit,
      auth.actorLabel,
      createdAt
    ];

    appendRowWithTextFormat_(kasSheet, newRow, TEXT_COLUMN_INDICES[SHEETS.KAS]);

    const createdObj = rowToObject_(HEADERS[SHEETS.KAS], newRow);
    appendAuditLog_(
      ss,
      auth.actorLabel,
      isRencana ? 'CREATE_RENCANA' : 'CREATE',
      SHEETS.KAS,
      null,
      createdObj,
      'Catat ' + (isRencana ? 'Rencana Belanja' : jenis) + ' (' + kategori + ')'
    );

    if (jenis === 'Pengeluaran') {
      notifyWaliKelasEmail_(
        configRead.map,
        isRencana ? 'Pengajuan Rencana Belanja' : 'Pengeluaran Baru Menunggu Audit',
        [
          'ID Transaksi : ' + kasId,
          'Tanggal      : ' + tanggal,
          'Jenis        : ' + (isRencana ? 'Rencana Belanja / Kasbon' : 'Pengeluaran Kas'),
          'Kategori     : ' + kategori,
          'Uraian       : ' + uraian,
          'Nominal      : Rp ' + nominal.toLocaleString('id-ID'),
          'Metode Dana  : ' + metode,
          'Dicatat Oleh : ' + auth.actorLabel
        ]
      );
    }

    return {
      kas: createdObj,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleUpdateKas_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const kasId = requireNonEmptyString_(payload.kasId, 'kasId');
    const alasan = requireNonEmptyString_(payload.alasan, 'Alasan koreksi buku kas');

    const kasSheet = ss.getSheetByName(SHEETS.KAS);
    const rows = readSheetObjects_(kasSheet, ['tanggal'], ['createdAt']);
    const existing = findRowByKey_(rows, 'kasId', kasId);
    if (!existing) {
      throw createAppError_('NOT_FOUND', 'Transaksi kas ' + kasId + ' tidak ditemukan.');
    }
    assertNotPeriodLocked_(configRead.map, auth, existing.tanggal, 'Transaksi kas periode terkunci');

    // Penguncian audit: Pengeluaran yang sudah Disetujui tidak boleh diubah Bendahara
    if (existing.jenis === 'Pengeluaran' && existing.statusAudit === 'Disetujui') {
      throw createAppError_(
        'AUDIT_LOCKED',
        'Transaksi ini sudah disetujui Wali Kelas dan terkunci. Minta Wali Kelas membuka statusnya (Reopen) terlebih dahulu jika perlu koreksi.'
      );
    }

    const jenis =
      payload.jenis !== undefined ? String(payload.jenis).trim() : existing.jenis;
    if (VALID_JENIS_KAS.indexOf(jenis) === -1) {
      throw createAppError_('VALIDATION_ERROR', 'Jenis transaksi kas tidak valid.');
    }

    const kategori =
      payload.kategori !== undefined
        ? requireNonEmptyString_(payload.kategori, 'Kategori')
        : existing.kategori;
    const uraian =
      payload.uraian !== undefined
        ? requireNonEmptyString_(payload.uraian, 'Uraian transaksi')
        : existing.uraian;
    const nominal =
      payload.nominal !== undefined
        ? parsePositiveNumber_(payload.nominal, 'Nominal')
        : Number(existing.nominal);
    const metode =
      payload.metode !== undefined ? String(payload.metode).trim() : existing.metode;
    if (VALID_METODE.indexOf(metode) === -1) {
      throw createAppError_('VALIDATION_ERROR', 'Metode pembayaran tidak valid.');
    }

    const tanggal =
      payload.tanggal !== undefined
        ? normalizeDateInput_(payload.tanggal)
        : existing.tanggal;
    assertNotPeriodLocked_(configRead.map, auth, tanggal, 'Tanggal baru transaksi kas');

    const isStillRencana =
      jenis === 'Pengeluaran' && payload.isRencana === true && !payload.realisasikanRencana;

    if (
      (jenis === 'Pengeluaran' && !isStillRencana && !payload.izinkanDanaTalangan) ||
      jenis === 'Mutasi Kas'
    ) {
      const iuranRows = readSheetObjects_(ss.getSheetByName(SHEETS.IURAN), ['tanggal'], ['createdAt']);
      assertSufficientWalletBalance_(
        configRead.map,
        iuranRows,
        rows,
        metode,
        nominal,
        kasId
      );
    }

    const oldLinkFoto = String(existing.linkFotoNota || '').trim();
    let linkFotoNota =
      payload.linkFotoNota !== undefined
        ? normalizeOptionalHttpUrl_(payload.linkFotoNota)
        : oldLinkFoto;

    if (payload.notaFile && payload.notaFile.base64) {
      const uploaded = uploadReceiptToDrive_(
        ss,
        configRead.map,
        configRead.rowMap,
        payload.notaFile,
        kasId
      );
      linkFotoNota = uploaded.fileUrl;
      if (oldLinkFoto && oldLinkFoto !== linkFotoNota) {
        trashDriveFileByUrl_(oldLinkFoto);
      }
    }

    const statusAudit = isStillRencana
      ? 'Rencana'
      : jenis === 'Pengeluaran'
        ? 'Pending'
        : 'Disetujui';
    const catatanAudit = isStillRencana
      ? 'Rencana belanja diperbarui'
      : jenis === 'Pengeluaran'
        ? payload.realisasikanRencana
          ? 'Realisasi dari rencana belanja yang disetujui'
          : ''
        : '-';

    const updatedValues = [
      existing.kasId,
      tanggal,
      jenis,
      kategori,
      uraian,
      nominal,
      metode,
      linkFotoNota,
      statusAudit,
      catatanAudit,
      existing.dicatatOleh,
      existing.createdAt
    ];

    updateRowWithTextFormat_(
      kasSheet,
      existing._rowIndex,
      updatedValues,
      TEXT_COLUMN_INDICES[SHEETS.KAS]
    );

    const updatedObj = rowToObject_(HEADERS[SHEETS.KAS], updatedValues);
    appendAuditLog_(
      ss,
      auth.actorLabel,
      'UPDATE',
      SHEETS.KAS,
      stripInternalFields_(existing),
      updatedObj,
      alasan
    );

    return {
      kas: updatedObj,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleDeleteKas_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const kasId = requireNonEmptyString_(payload.kasId, 'kasId');
    const alasan = requireNonEmptyString_(payload.alasan, 'Alasan penghapusan kas');

    const kasSheet = ss.getSheetByName(SHEETS.KAS);
    const rows = readSheetObjects_(kasSheet, ['tanggal'], ['createdAt']);
    const existing = findRowByKey_(rows, 'kasId', kasId);
    if (!existing) {
      throw createAppError_('NOT_FOUND', 'Transaksi kas ' + kasId + ' tidak ditemukan.');
    }
    assertNotPeriodLocked_(configRead.map, auth, existing.tanggal, 'Transaksi kas periode terkunci');

    if (existing.jenis === 'Pengeluaran' && existing.statusAudit === 'Disetujui') {
      throw createAppError_(
        'AUDIT_LOCKED',
        'Transaksi yang sudah disetujui Wali Kelas terkunci dan tidak dapat dihapus langsung.'
      );
    }

    if (existing.linkFotoNota) {
      trashDriveFileByUrl_(existing.linkFotoNota);
    }

    const oldData = stripInternalFields_(existing);
    kasSheet.deleteRow(existing._rowIndex);

    appendAuditLog_(ss, auth.actorLabel, 'DELETE', SHEETS.KAS, oldData, null, alasan);

    return {
      deletedId: kasId,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleAuditKas_(ss, auth, payload) {
  return withScriptLock_(function () {
    const kasId = requireNonEmptyString_(payload.kasId, 'kasId');
    const statusAudit = String(payload.statusAudit || 'Disetujui').trim();
    if (['Disetujui', 'Ditolak', 'Rencana Disetujui'].indexOf(statusAudit) === -1) {
      throw createAppError_(
        'VALIDATION_ERROR',
        'Keputusan audit harus Disetujui, Rencana Disetujui, atau Ditolak.'
      );
    }

    const alasan = String(payload.alasan || '').trim();
    if (statusAudit === 'Ditolak' && !alasan) {
      throw createAppError_('VALIDATION_ERROR', 'Alasan penolakan wajib diisi agar dapat diperbaiki Bendahara.');
    }

    const kasSheet = ss.getSheetByName(SHEETS.KAS);
    const rows = readSheetObjects_(kasSheet, ['tanggal'], ['createdAt']);
    const existing = findRowByKey_(rows, 'kasId', kasId);
    if (!existing) {
      throw createAppError_('NOT_FOUND', 'Transaksi kas ' + kasId + ' tidak ditemukan.');
    }

    const catatanAudit = alasan || 'Verifikasi nota disetujui Wali Kelas';
    const updatedValues = [
      existing.kasId,
      existing.tanggal,
      existing.jenis,
      existing.kategori,
      existing.uraian,
      Number(existing.nominal),
      existing.metode,
      existing.linkFotoNota || '',
      statusAudit,
      catatanAudit,
      existing.dicatatOleh,
      existing.createdAt
    ];

    updateRowWithTextFormat_(
      kasSheet,
      existing._rowIndex,
      updatedValues,
      TEXT_COLUMN_INDICES[SHEETS.KAS]
    );

    const updatedObj = rowToObject_(HEADERS[SHEETS.KAS], updatedValues);
    appendAuditLog_(
      ss,
      auth.actorLabel,
      statusAudit === 'Disetujui' ? 'APPROVE_AUDIT' : 'REJECT_AUDIT',
      SHEETS.KAS,
      stripInternalFields_(existing),
      updatedObj,
      catatanAudit
    );

    return {
      kas: updatedObj,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

/**
 * Membuka kembali (Reopen) transaksi Pengeluaran yang sudah Disetujui menjadi Pending
 * agar Bendahara dapat melakukan koreksi/penghapusan. Khusus Wali Kelas.
 */
function handleReopenKas_(ss, auth, payload) {
  return withScriptLock_(function () {
    const kasId = requireNonEmptyString_(payload.kasId, 'kasId');
    const alasan = requireNonEmptyString_(payload.alasan, 'Alasan pembukaan kembali (Reopen)');

    const kasSheet = ss.getSheetByName(SHEETS.KAS);
    const rows = readSheetObjects_(kasSheet, ['tanggal'], ['createdAt']);
    const existing = findRowByKey_(rows, 'kasId', kasId);
    if (!existing) {
      throw createAppError_('NOT_FOUND', 'Transaksi kas ' + kasId + ' tidak ditemukan.');
    }

    const updatedValues = [
      existing.kasId,
      existing.tanggal,
      existing.jenis,
      existing.kategori,
      existing.uraian,
      Number(existing.nominal),
      existing.metode,
      existing.linkFotoNota || '',
      'Pending',
      'Dibuka kembali oleh Wali Kelas: ' + alasan,
      existing.dicatatOleh,
      existing.createdAt
    ];

    updateRowWithTextFormat_(
      kasSheet,
      existing._rowIndex,
      updatedValues,
      TEXT_COLUMN_INDICES[SHEETS.KAS]
    );

    const updatedObj = rowToObject_(HEADERS[SHEETS.KAS], updatedValues);
    appendAuditLog_(
      ss,
      auth.actorLabel,
      'REOPEN_AUDIT',
      SHEETS.KAS,
      stripInternalFields_(existing),
      updatedObj,
      alasan
    );

    return {
      kas: updatedObj,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleIncrementMingguAktif_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const currentWeek = Math.max(0, Number(configRead.map.minggu_aktif) || 0);
    const nextWeek = currentWeek + 1;

    setConfigValue_(ss, configRead.rowMap, 'minggu_aktif', String(nextWeek));
    appendAuditLog_(
      ss,
      auth.actorLabel,
      'INCREMENT_WEEK',
      SHEETS.CONFIG,
      { minggu_aktif: String(currentWeek) },
      { minggu_aktif: String(nextWeek) },
      String(payload.alasan || 'Penambahan minggu aktif ke-' + nextWeek).trim()
    );

    return {
      mingguAktif: nextWeek,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

/**
 * Pengaturan identitas akun & parameter kelas sesuai wewenang peran:
 * - Wali Kelas: identitas Wali Kelas, identitas sekolah/kelas, PIN Wali Kelas & reset PIN Bendahara.
 * - Bendahara: identitas Bendahara, parameter tarif/kas, identitas kelas, & PIN Bendahara (dilarang ubah PIN/profil Wali Kelas).
 */
function handleUpdateConfig_(ss, auth, payload) {
  return withScriptLock_(function () {
    const updates = payload.updates || payload.config || {};
    if (typeof updates !== 'object' || Array.isArray(updates)) {
      throw createAppError_('VALIDATION_ERROR', 'Payload updates config tidak valid.');
    }

    if (
      auth.role === 'Bendahara' &&
      Object.prototype.hasOwnProperty.call(updates, 'pin_wali_kelas') &&
      String(updates.pin_wali_kelas || '').trim() !== ''
    ) {
      throw createAppError_(
        'FORBIDDEN',
        'Bendahara tidak diizinkan mengubah PIN Wali Kelas.'
      );
    }

    const configRead = readConfigMap_(ss);
    const isParamLocked = String(configRead.map.kunci_parameter_kas || 'TIDAK').toUpperCase() === 'YA';

    // Jika Wali Kelas mengunci parameter kas, Bendahara tidak boleh mengubah Saldo Awal atau Tarif
    const bendaharaBaseKeys = [
      'bendahara',
      'nis_bendahara',
      'wa_bendahara',
      'bendahara_2',
      'nis_bendahara_2',
      'wa_bendahara_2',
      'info_rekening',
      'nama_sekolah',
      'nama_kelas',
      'tahun_ajaran',
      'semester',
      'kota_surat',
      'drive_folder_id_nota',
      'nota_drive_publik',
      'pin_bendahara',
      'pin_bendahara_2'
    ];
    if (!isParamLocked) {
      bendaharaBaseKeys.push(
        'tarif_mingguan',
        'minggu_aktif',
        'saldo_awal_tunai',
        'saldo_awal_nontunai'
      );
    }

    const allowedKeys =
      auth.role === 'Wali Kelas'
        ? [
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
          ]
        : bendaharaBaseKeys;

    const numericNonNegKeys = [
      'tarif_mingguan',
      'minggu_aktif',
      'saldo_awal_tunai',
      'saldo_awal_nontunai'
    ];

    const oldSnapshot = {};
    const newSnapshot = {};
    const candidateMap = Object.assign({}, configRead.map);
    const rawNewPins = {};

    Object.keys(updates).forEach(function (key) {
      if (allowedKeys.indexOf(key) === -1) return;
      const rawVal = updates[key];
      if (rawVal === undefined || rawVal === null) return;

      let strVal = String(rawVal).trim();
      if (numericNonNegKeys.indexOf(key) !== -1) {
        strVal = String(parseNonNegativeNumber_(rawVal, key));
      }

      if (SENSITIVE_CONFIG_KEYS.indexOf(key) !== -1) {
        if (strVal === '') return;
        if (strVal.length < 4) {
          throw createAppError_('VALIDATION_ERROR', 'Password / PIN minimal 4 karakter.');
        }
        rawNewPins[key] = strVal;
        candidateMap[key] = hashPin_(ss, strVal);
        return;
      }

      candidateMap[key] = strVal;
    });

    const p1 = String(candidateMap.pin_bendahara || '').trim();
    const p2 = String(candidateMap.pin_bendahara_2 || '').trim();
    const pw = String(candidateMap.pin_wali_kelas || '').trim();
    const collideP1Pw =
      (rawNewPins.pin_bendahara && verifyPinMatch_(ss, configRead.map.pin_wali_kelas, rawNewPins.pin_bendahara)) ||
      (rawNewPins.pin_wali_kelas && verifyPinMatch_(ss, configRead.map.pin_bendahara, rawNewPins.pin_wali_kelas)) ||
      (p1 && pw && p1 === pw);
    const collideP2 =
      Boolean(p2) &&
      ((rawNewPins.pin_bendahara_2 &&
        (verifyPinMatch_(ss, configRead.map.pin_bendahara, rawNewPins.pin_bendahara_2) ||
          verifyPinMatch_(ss, configRead.map.pin_wali_kelas, rawNewPins.pin_bendahara_2))) ||
        (rawNewPins.pin_bendahara && verifyPinMatch_(ss, configRead.map.pin_bendahara_2, rawNewPins.pin_bendahara)) ||
        (rawNewPins.pin_wali_kelas && verifyPinMatch_(ss, configRead.map.pin_bendahara_2, rawNewPins.pin_wali_kelas)) ||
        p2 === p1 ||
        p2 === pw);
    if (collideP1Pw || collideP2) {
      throw createAppError_(
        'VALIDATION_ERROR',
        'Password / PIN Wali Kelas, Bendahara 1, dan Bendahara 2 tidak boleh sama.'
      );
    }

    // Jika tarif_mingguan berubah pada minggu > 1, catat di riwayat_tarif_json agar tidak berlaku surut
    const oldTarif = Number(configRead.map.tarif_mingguan) || 0;
    const newTarif = Number(candidateMap.tarif_mingguan) || 0;
    const activeW = Math.max(1, Number(candidateMap.minggu_aktif) || 1);
    if (newTarif > 0 && newTarif !== oldTarif) {
      const historyList = parseTariffHistory_(configRead.map.riwayat_tarif_json, oldTarif || newTarif);
      const filtered = historyList.filter(function (h) {
        return Number(h.mulai) < activeW;
      });
      filtered.push({ mulai: activeW, tarif: newTarif });
      filtered.sort(function (a, b) {
        return Number(a.mulai) - Number(b.mulai);
      });
      const serialized = JSON.stringify(filtered);
      setConfigValue_(ss, configRead.rowMap, 'riwayat_tarif_json', serialized);
      candidateMap.riwayat_tarif_json = serialized;
    }

    Object.keys(updates).forEach(function (key) {
      if (allowedKeys.indexOf(key) === -1) return;
      if (
        SENSITIVE_CONFIG_KEYS.indexOf(key) !== -1 &&
        String(updates[key] || '').trim() === ''
      ) {
        return;
      }

      const prevVal = Object.prototype.hasOwnProperty.call(configRead.map, key)
        ? String(configRead.map[key])
        : '';
      const nextVal = String(candidateMap[key]);

      if (prevVal !== nextVal) {
        setConfigValue_(ss, configRead.rowMap, key, nextVal);
        const isSensitive = SENSITIVE_CONFIG_KEYS.indexOf(key) !== -1;
        oldSnapshot[key] = isSensitive ? '***REDACTED***' : prevVal;
        newSnapshot[key] = isSensitive ? '***REDACTED***' : nextVal;
      }
    });

    if (Object.keys(newSnapshot).length > 0) {
      appendAuditLog_(
        ss,
        auth.actorLabel,
        'UPDATE_CONFIG',
        SHEETS.CONFIG,
        oldSnapshot,
        newSnapshot,
        String(payload.alasan || 'Pembaruan profil & konfigurasi oleh ' + auth.role).trim()
      );
    }

    const refreshedAuth = {
      role: auth.role,
      subRole: auth.subRole || auth.role,
      actorLabel:
        auth.role === 'Bendahara'
          ? auth.subRole === 'Bendahara 2'
            ? candidateMap.bendahara_2
              ? 'Bendahara 2 (' + candidateMap.bendahara_2 + ')'
              : 'Bendahara 2'
            : candidateMap.bendahara
              ? 'Bendahara 1 (' + candidateMap.bendahara + ')'
              : 'Bendahara 1'
          : candidateMap.wali_kelas
            ? 'Wali Kelas (' + candidateMap.wali_kelas + ')'
            : 'Wali Kelas'
    };

    return {
      updatedKeys: Object.keys(newSnapshot),
      actorLabel: refreshedAuth.actorLabel,
      adminData: buildAdminData_(ss, refreshedAuth)
    };
  });
}

function handleSaveCashOpname_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const fisikTunai = parseNonNegativeNumber_(payload.fisikTunai, 'Hitung fisik tunai');
    const bukuTunai = Number(payload.bukuTunai) || 0;
    const bukuNonTunai = Number(payload.bukuNonTunai) || 0;
    const selisih = fisikTunai - bukuTunai;
    const catatan = String(payload.catatan || '').trim();

    let list = [];
    try {
      list = JSON.parse(configRead.map.riwayat_opname_json || '[]');
      if (!Array.isArray(list)) list = [];
    } catch (e) {
      list = [];
    }

    const record = {
      id: 'OPN-' + Utilities.formatDate(new Date(), TIMEZONE, 'yyyyMMddHHmmss'),
      tanggal: todayDate_(),
      timestamp: nowIso_(),
      fisikTunai: fisikTunai,
      bukuTunai: bukuTunai,
      bukuNonTunai: bukuNonTunai,
      selisih: selisih,
      catatan: catatan || (selisih === 0 ? 'Saldo fisik sesuai buku' : 'Terdapat selisih fisik'),
      pemeriksa: auth.actorLabel
    };

    list.unshift(record);
    list = list.slice(0, 36);
    setConfigValue_(ss, configRead.rowMap, 'riwayat_opname_json', JSON.stringify(list));

    appendAuditLog_(
      ss,
      auth.actorLabel,
      'SAVE_CASH_OPNAME',
      SHEETS.CONFIG,
      null,
      record,
      record.catatan
    );

    return {
      opnameRecord: record,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleSavePatunganProgram_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    let programs = [];
    try {
      programs = JSON.parse(configRead.map.program_patungan_json || '[]');
      if (!Array.isArray(programs)) programs = [];
    } catch (e) {
      programs = [];
    }

    const mode = String(payload.mode || 'create').trim();
    if (mode === 'delete' || mode === 'toggle') {
      const targetId = requireNonEmptyString_(payload.id, 'ID Program Patungan');
      if (mode === 'delete') {
        programs = programs.filter(function (p) {
          return p.id !== targetId;
        });
      } else {
        programs = programs.map(function (p) {
          if (p.id === targetId) {
            return Object.assign({}, p, {
              status: p.status === 'Selesai' ? 'Aktif' : 'Selesai'
            });
          }
          return p;
        });
      }
    } else {
      const nama = requireNonEmptyString_(payload.nama, 'Nama program patungan');
      const targetPerSiswa = parsePositiveNumber_(payload.targetPerSiswa, 'Nominal per siswa');
      const newProg = {
        id: 'EVT-' + padNumber_(programs.length + 1, 2) + '-' + String(new Date().getTime()).slice(-4),
        nama: nama,
        targetPerSiswa: targetPerSiswa,
        keterangan: String(payload.keterangan || '').trim(),
        status: 'Aktif',
        createdAt: todayDate_()
      };
      programs.unshift(newProg);
    }

    setConfigValue_(ss, configRead.rowMap, 'program_patungan_json', JSON.stringify(programs));
    appendAuditLog_(
      ss,
      auth.actorLabel,
      'UPDATE_PATUNGAN_PROGRAM',
      SHEETS.CONFIG,
      null,
      { totalPrograms: programs.length, mode: mode },
      String(payload.alasan || 'Pembaruan program patungan khusus kelas').trim()
    );

    return {
      programs: programs,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

function handleCloseSemesterBook_(ss, auth, payload) {
  return withScriptLock_(function () {
    const alasan = requireNonEmptyString_(payload.alasan, 'Catatan tutup buku semester');
    const configRead = readConfigMap_(ss);
    const students = readSheetObjects_(ss.getSheetByName(SHEETS.SISWA), ['tglNonaktif'], ['deletedAt']);
    const iuranSheet = ss.getSheetByName(SHEETS.IURAN);
    const kasSheet = ss.getSheetByName(SHEETS.KAS);
    const iuran = readSheetObjects_(iuranSheet, ['tanggal'], ['createdAt']);
    const kas = readSheetObjects_(kasSheet, ['tanggal'], ['createdAt']);
    const computed = computeSummaryAndStudents_(configRead.map, students, iuran, kas);

    const oldSemester = String(configRead.map.semester || 'Ganjil').trim();
    const oldTahunAjaran = String(configRead.map.tahun_ajaran || '').trim();
    const nextSemester = payload.nextSemester || (oldSemester === 'Ganjil' ? 'Genap' : 'Ganjil');
    const nextTahunAjaran = String(payload.nextTahunAjaran || oldTahunAjaran || '').trim();
    const stamp = Utilities.formatDate(new Date(), TIMEZONE, 'yyyyMMdd_HHmm');
    const arsipId = 'ARS-' + stamp;

    const arsipSheet = ensureArsipSheet_(ss);
    const iuranCompact = iuran.map(stripInternalFields_).slice(0, 350);
    const kasCompact = kas.map(stripInternalFields_).slice(0, 350);
    appendRowWithTextFormat_(
      arsipSheet,
      [
        arsipId,
        oldTahunAjaran || '-',
        oldSemester,
        nowIso_(),
        auth.actorLabel,
        JSON.stringify(computed.summary),
        JSON.stringify(iuranCompact),
        JSON.stringify(kasCompact)
      ],
      TEXT_COLUMN_INDICES[SHEETS.ARSIP]
    );

    // Arsipkan lembar Transaksi_Iuran & Buku_Kas_Umum ke tab Arsip sebelum direset
    if (iuranSheet.getLastRow() > 1) {
      const arsipIuran = iuranSheet.copyTo(ss);
      arsipIuran.setName('Arsip_Iuran_' + oldSemester + '_' + stamp);
      iuranSheet.deleteRows(2, iuranSheet.getLastRow() - 1);
    }
    if (kasSheet.getLastRow() > 1) {
      const arsipKas = kasSheet.copyTo(ss);
      arsipKas.setName('Arsip_Kas_' + oldSemester + '_' + stamp);
      kasSheet.deleteRows(2, kasSheet.getLastRow() - 1);
    }

    const carryTunai = Math.max(0, Number(computed.summary.saldoTunai) || 0);
    const carryNonTunai = Math.max(0, Number(computed.summary.saldoNonTunai) || 0);

    setConfigValue_(ss, configRead.rowMap, 'saldo_awal_tunai', String(carryTunai));
    setConfigValue_(ss, configRead.rowMap, 'saldo_awal_nontunai', String(carryNonTunai));
    setConfigValue_(ss, configRead.rowMap, 'semester', nextSemester);
    if (nextTahunAjaran) {
      setConfigValue_(ss, configRead.rowMap, 'tahun_ajaran', nextTahunAjaran);
    }
    setConfigValue_(ss, configRead.rowMap, 'minggu_aktif', '1');
    setConfigValue_(ss, configRead.rowMap, 'riwayat_tarif_json', '');
    setConfigValue_(ss, configRead.rowMap, 'tanggal_kunci_buku', '');

    appendAuditLog_(
      ss,
      auth.actorLabel,
      'CLOSE_SEMESTER_BOOK',
      SHEETS.CONFIG,
      { semester: oldSemester, summary: computed.summary },
      {
        semester: nextSemester,
        tahun_ajaran: nextTahunAjaran,
        saldo_awal_tunai: carryTunai,
        saldo_awal_nontunai: carryNonTunai
      },
      alasan
    );

    return {
      closedSemester: oldSemester,
      nextSemester: nextSemester,
      adminData: buildAdminData_(ss, auth)
    };
  });
}

/**
 * Governance khusus Wali Kelas: mengganti PIN Wali Kelas sendiri dan/atau
 * mereset PIN Bendahara apabila pengurus berganti atau lupa PIN.
 */
function handleWaliUpdatePins_(ss, auth, payload) {
  return withScriptLock_(function () {
    const configRead = readConfigMap_(ss);
    const newWaliPin = String(payload.pin_wali_kelas || '').trim();
    const newBendaharaPin = String(payload.pin_bendahara || '').trim();
    const alasan = String(payload.alasan || 'Pembaruan keamanan PIN oleh Wali Kelas').trim();

    if (!newWaliPin && !newBendaharaPin) {
      throw createAppError_('VALIDATION_ERROR', 'Isi minimal satu PIN baru yang ingin diubah.');
    }
    if (newWaliPin && newWaliPin.length < 4) {
      throw createAppError_('VALIDATION_ERROR', 'PIN Wali Kelas minimal 4 karakter.');
    }
    if (newBendaharaPin && newBendaharaPin.length < 4) {
      throw createAppError_('VALIDATION_ERROR', 'PIN Bendahara minimal 4 karakter.');
    }

    const finalWaliPin = newWaliPin ? hashPin_(ss, newWaliPin) : String(configRead.map.pin_wali_kelas || '').trim();
    const finalBendaharaPin = newBendaharaPin ? hashPin_(ss, newBendaharaPin) : String(configRead.map.pin_bendahara || '').trim();

    if (
      (newWaliPin && verifyPinMatch_(ss, configRead.map.pin_bendahara, newWaliPin)) ||
      (newBendaharaPin && verifyPinMatch_(ss, configRead.map.pin_wali_kelas, newBendaharaPin)) ||
      finalWaliPin === finalBendaharaPin
    ) {
      throw createAppError_('VALIDATION_ERROR', 'PIN Bendahara dan PIN Wali Kelas tidak boleh sama.');
    }

    const changed = {};
    if (newWaliPin && !verifyPinMatch_(ss, configRead.map.pin_wali_kelas, newWaliPin)) {
      setConfigValue_(ss, configRead.rowMap, 'pin_wali_kelas', finalWaliPin);
      changed.pin_wali_kelas = '***UPDATED***';
    }
    if (newBendaharaPin && !verifyPinMatch_(ss, configRead.map.pin_bendahara, newBendaharaPin)) {
      setConfigValue_(ss, configRead.rowMap, 'pin_bendahara', finalBendaharaPin);
      changed.pin_bendahara = '***RESET***';
    }

    if (Object.keys(changed).length > 0) {
      appendAuditLog_(
        ss,
        auth.actorLabel,
        'UPDATE_SECURITY_PINS',
        SHEETS.CONFIG,
        { note: '***REDACTED***' },
        changed,
        alasan
      );
    }

    return {
      updatedPins: Object.keys(changed),
      newWaliPinChanged: Boolean(newWaliPin),
      adminData: buildAdminData_(ss, auth)
    };
  });
}

/* ============================================================================
 * PEMBACAAN DATA & KALKULASI KEUANGAN
 * ============================================================================ */

function buildAdminData_(ss, auth) {
  const configRead = readConfigMap_(ss);
  const students = readSheetObjects_(ss.getSheetByName(SHEETS.SISWA), ['tglNonaktif'], ['deletedAt']);
  const iuran = readSheetObjects_(ss.getSheetByName(SHEETS.IURAN), ['tanggal'], ['createdAt']);
  const kas = readSheetObjects_(ss.getSheetByName(SHEETS.KAS), ['tanggal'], ['createdAt']);
  const auditLogs = readSheetObjects_(ss.getSheetByName(SHEETS.AUDIT), [], ['timestamp']);

  const computed = computeSummaryAndStudents_(configRead.map, students, iuran, kas);

  const safeConfig = {};
  Object.keys(configRead.map).forEach(function (key) {
    if (SENSITIVE_CONFIG_KEYS.indexOf(key) === -1) {
      safeConfig[key] = configRead.map[key];
    }
  });

  const iuranClean = iuran
    .map(stripInternalFields_)
    .sort(function (a, b) {
      return String(b.tanggal).localeCompare(String(a.tanggal)) ||
        String(b.createdAt).localeCompare(String(a.createdAt));
    });

  const kasClean = kas
    .map(stripInternalFields_)
    .sort(function (a, b) {
      return String(b.tanggal).localeCompare(String(a.tanggal)) ||
        String(b.createdAt).localeCompare(String(a.createdAt));
    });

  const auditClean = auditLogs
    .map(stripInternalFields_)
    .sort(function (a, b) {
      return String(b.timestamp).localeCompare(String(a.timestamp));
    })
    .slice(0, 300);

  const deletedStudents = students
    .filter(function (s) {
      return Boolean(String(s.deletedAt || '').trim());
    })
    .map(stripInternalFields_);

  return {
    role: auth.role,
    subRole: auth.subRole || auth.role,
    actorLabel: auth.actorLabel,
    config: safeConfig,
    summary: computed.summary,
    students: computed.students,
    deletedStudents: deletedStudents,
    iuran: iuranClean,
    kas: kasClean,
    auditLogs: auditClean,
    archives: readArchivesList_(ss),
    cashflowMonthly: computed.cashflowMonthly,
    serverTime: nowIso_()
  };
}

function parseTariffHistory_(riwayatJson, defaultTarif) {
  const base = Math.max(0, Number(defaultTarif) || 0);
  if (!riwayatJson) return [{ mulai: 1, tarif: base }];
  try {
    const parsed = JSON.parse(riwayatJson);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .map(function (item) {
          return {
            mulai: Math.max(1, Number(item.mulai) || 1),
            tarif: Math.max(0, Number(item.tarif) || 0)
          };
        })
        .sort(function (a, b) {
          return a.mulai - b.mulai;
        });
    }
  } catch (e) {}
  return [{ mulai: 1, tarif: base }];
}

function getTarifForWeek_(weekNum, historyList, fallbackTarif) {
  let active = Math.max(0, Number(fallbackTarif) || 0);
  for (let i = 0; i < historyList.length; i += 1) {
    if (weekNum >= historyList[i].mulai) {
      active = historyList[i].tarif;
    }
  }
  return active;
}

function computeHistoricalObligation_(mingguMulai, mingguAktif, fallbackTarif, historyList) {
  if (mingguAktif < mingguMulai) return 0;
  let sum = 0;
  for (let w = mingguMulai; w <= mingguAktif; w += 1) {
    sum += getTarifForWeek_(w, historyList, fallbackTarif);
  }
  return sum;
}

function computeSummaryAndStudents_(configMap, rawStudents, rawIuran, rawKas) {
  const tarif = Math.max(0, Number(configMap.tarif_mingguan) || 0);
  const mingguAktif = Math.max(0, Number(configMap.minggu_aktif) || 0);
  const historyList = parseTariffHistory_(configMap.riwayat_tarif_json, tarif);

  const saldoAwalTunai = Math.max(0, Number(configMap.saldo_awal_tunai) || 0);
  const saldoAwalNonTunai = Math.max(0, Number(configMap.saldo_awal_nontunai) || 0);

  let iuranTunai = 0;
  let iuranNonTunai = 0;
  const paidByStudent = {};
  const lastPayDateByStudent = {};

  rawIuran.forEach(function (tx) {
    const nominal = Math.max(0, Number(tx.nominalBayar) || 0);
    if (tx.metode === 'Transfer-QRIS') iuranNonTunai += nominal;
    else iuranTunai += nominal;

    const sid = String(tx.studentId || '').trim();
    if (sid) {
      paidByStudent[sid] = (paidByStudent[sid] || 0) + nominal;
      const tgl = String(tx.tanggal || '');
      if (!lastPayDateByStudent[sid] || tgl > lastPayDateByStudent[sid]) {
        lastPayDateByStudent[sid] = tgl;
      }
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

  rawKas.forEach(function (row) {
    const statusAudit = String(row.statusAudit || 'Pending').trim();
    const nominal = Math.max(0, Number(row.nominal) || 0);
    const isNonTunai = row.metode === 'Transfer-QRIS';

    if (row.jenis === 'Pengeluaran') {
      if (statusAudit === 'Rencana' || statusAudit === 'Rencana Disetujui') {
        rencanaCount += 1;
        return; // Rencana belanja belum memotong saldo kas fisik
      }
      if (statusAudit === 'Pending') {
        pendingAuditCount += 1;
        if (isNonTunai) pendingPengeluaranNonTunai += nominal;
        else pendingPengeluaranTunai += nominal;
      } else if (statusAudit === 'Disetujui') {
        approvedAuditCount += 1;
      } else if (statusAudit === 'Ditolak') {
        rejectedAuditCount += 1;
        return;
      }
    }

    if (statusAudit === 'Ditolak') return;

    if (row.jenis === 'Pemasukan Lain') {
      if (isNonTunai) pemasukanLainNonTunai += nominal;
      else pemasukanLainTunai += nominal;
    } else if (row.jenis === 'Pengeluaran') {
      if (isNonTunai) pengeluaranNonTunai += nominal;
      else pengeluaranTunai += nominal;
    } else if (row.jenis === 'Mutasi Kas') {
      // metode adalah dompet SUMBER dana yang ditarik/dipindahkan
      if (isNonTunai) {
        // Tarik Tunai dari Rekening/QRIS -> mengurangi NonTunai, menambah Tunai
        mutasiKeTunai += nominal;
      } else {
        // Setor Tunai ke Rekening/QRIS -> mengurangi Tunai, menambah NonTunai
        mutasiKeNonTunai += nominal;
      }
    }
  });

  const saldoTunai =
    saldoAwalTunai + iuranTunai + pemasukanLainTunai - pengeluaranTunai + mutasiKeTunai - mutasiKeNonTunai;
  const saldoNonTunai =
    saldoAwalNonTunai + iuranNonTunai + pemasukanLainNonTunai - pengeluaranNonTunai + mutasiKeNonTunai - mutasiKeTunai;
  const saldoTotal = saldoTunai + saldoNonTunai;
  const pendingPengeluaranTotal = pendingPengeluaranTunai + pendingPengeluaranNonTunai;
  const saldoTerverifikasi = saldoTotal + pendingPengeluaranTotal;

  let jumlahSiswaAktif = 0;
  let jumlahLunas = 0;
  let jumlahKurang = 0;
  let jumlahMenunggak = 0;
  let jumlahDispensasiPindah = 0;
  let totalKewajibanAktif = 0;
  let totalTunggakanAktif = 0;
  let totalRealisasiKewajiban = 0;

  const activeStudents = rawStudents
    .filter(function (s) {
      return !String(s.deletedAt || '').trim();
    })
    .map(function (s) {
      const clean = stripInternalFields_(s);
      const totalBayar = paidByStudent[clean.studentId] || 0;
      const isExempt = clean.status === 'Dispensasi' || clean.status === 'Pindah';
      const mingguMulai = Math.max(1, Number(clean.mingguMulai) || 1);
      const mingguWajib = isExempt
        ? 0
        : Math.max(0, mingguAktif - mingguMulai + 1);

      const kewajibanTotal = isExempt
        ? 0
        : computeHistoricalObligation_(mingguMulai, mingguAktif, tarif, historyList);
      const mingguTerbayar = tarif > 0 ? Math.floor(totalBayar / tarif) : 0;
      const cicilanTerkumpul = tarif > 0 ? totalBayar % tarif : 0;
      const sisaCicilan =
        !isExempt && cicilanTerkumpul > 0 && totalBayar < kewajibanTotal
          ? tarif - cicilanTerkumpul
          : 0;
      const tunggakanNominal = isExempt
        ? 0
        : Math.max(0, kewajibanTotal - totalBayar);
      const tunggakanMinggu =
        !isExempt && tarif > 0 ? Math.ceil(tunggakanNominal / tarif) : 0;
      const kelebihanBayar = isExempt
        ? 0
        : Math.max(0, totalBayar - kewajibanTotal);

      let statusBayar = clean.status;
      if (!isExempt) {
        jumlahSiswaAktif += 1;
        totalKewajibanAktif += kewajibanTotal;
        totalRealisasiKewajiban += Math.min(totalBayar, kewajibanTotal);
        totalTunggakanAktif += tunggakanNominal;

        if (tunggakanNominal === 0) {
          statusBayar = 'Lunas';
          jumlahLunas += 1;
        } else if (tunggakanNominal < tarif) {
          statusBayar = 'Kurang';
          jumlahKurang += 1;
        } else {
          statusBayar = 'Menunggak';
          jumlahMenunggak += 1;
        }
      } else {
        jumlahDispensasiPindah += 1;
      }

      return Object.assign(clean, {
        mingguMulai: mingguMulai,
        mingguWajib: mingguWajib,
        totalBayar: totalBayar,
        kewajibanTotal: kewajibanTotal,
        mingguTerbayar: mingguTerbayar,
        cicilanTerkumpul: cicilanTerkumpul,
        sisaCicilan: sisaCicilan,
        tunggakanNominal: tunggakanNominal,
        tunggakanMinggu: tunggakanMinggu,
        kelebihanBayar: kelebihanBayar,
        statusBayar: statusBayar,
        lastPaymentDate: lastPayDateByStudent[clean.studentId] || ''
      });
    })
    .sort(function (a, b) {
      return String(a.namaLengkap).localeCompare(String(b.namaLengkap), 'id');
    });

  const persentaseKepatuhan =
    totalKewajibanAktif > 0
      ? Math.round((totalRealisasiKewajiban / totalKewajibanAktif) * 1000) / 10
      : 100;

  const monthlyMap = {};
  rawIuran.forEach(function (tx) {
    const ym = String(tx.tanggal || '').slice(0, 7);
    if (!ym) return;
    if (!monthlyMap[ym]) monthlyMap[ym] = { periode: ym, masuk: 0, keluar: 0 };
    monthlyMap[ym].masuk += Math.max(0, Number(tx.nominalBayar) || 0);
  });

  rawKas.forEach(function (row) {
    const st = String(row.statusAudit || '');
    if (st === 'Ditolak' || st === 'Rencana' || st === 'Rencana Disetujui') return;
    if (row.jenis === 'Mutasi Kas') return;
    const ym = String(row.tanggal || '').slice(0, 7);
    if (!ym) return;
    if (!monthlyMap[ym]) monthlyMap[ym] = { periode: ym, masuk: 0, keluar: 0 };
    const nom = Math.max(0, Number(row.nominal) || 0);
    if (row.jenis === 'Pemasukan Lain') monthlyMap[ym].masuk += nom;
    else if (row.jenis === 'Pengeluaran') monthlyMap[ym].keluar += nom;
  });

  const cashflowMonthly = Object.keys(monthlyMap)
    .sort()
    .map(function (ym) {
      return monthlyMap[ym];
    });

  return {
    summary: {
      tarifMingguan: tarif,
      mingguAktif: mingguAktif,
      saldoAwalTunai: saldoAwalTunai,
      saldoAwalNonTunai: saldoAwalNonTunai,
      iuranTunai: iuranTunai,
      iuranNonTunai: iuranNonTunai,
      totalIuran: iuranTunai + iuranNonTunai,
      pemasukanLainTunai: pemasukanLainTunai,
      pemasukanLainNonTunai: pemasukanLainNonTunai,
      totalPemasukanLain: pemasukanLainTunai + pemasukanLainNonTunai,
      pengeluaranTunai: pengeluaranTunai,
      pengeluaranNonTunai: pengeluaranNonTunai,
      totalPengeluaran: pengeluaranTunai + pengeluaranNonTunai,
      pendingPengeluaranTunai: pendingPengeluaranTunai,
      pendingPengeluaranNonTunai: pendingPengeluaranNonTunai,
      pendingPengeluaranTotal: pendingPengeluaranTotal,
      mutasiKeTunai: mutasiKeTunai,
      mutasiKeNonTunai: mutasiKeNonTunai,
      saldoTunai: saldoTunai,
      saldoNonTunai: saldoNonTunai,
      saldoTotal: saldoTotal,
      saldoTerverifikasi: saldoTerverifikasi,
      jumlahSiswaTotal: activeStudents.length,
      jumlahSiswaAktif: jumlahSiswaAktif,
      jumlahLunas: jumlahLunas,
      jumlahKurang: jumlahKurang,
      jumlahMenunggak: jumlahMenunggak,
      jumlahDispensasiPindah: jumlahDispensasiPindah,
      totalKewajibanAktif: totalKewajibanAktif,
      totalRealisasiKewajiban: totalRealisasiKewajiban,
      totalTunggakanAktif: totalTunggakanAktif,
      persentaseKepatuhan: persentaseKepatuhan,
      pendingAuditCount: pendingAuditCount,
      approvedAuditCount: approvedAuditCount,
      rejectedAuditCount: rejectedAuditCount,
      rencanaCount: rencanaCount
    },
    students: activeStudents,
    cashflowMonthly: cashflowMonthly
  };
}

/* ============================================================================
 * GOOGLE DRIVE UPLOAD (BUKTI NOTA)
 * ============================================================================ */

function uploadReceiptToDrive_(ss, configMap, configRowMap, notaFile, prefixId) {
  if (!notaFile || !notaFile.base64) {
    throw createAppError_('VALIDATION_ERROR', 'File bukti nota tidak ditemukan.');
  }

  let base64Str = String(notaFile.base64).trim();
  let mimeType = String(notaFile.mimeType || 'image/jpeg').trim().toLowerCase();

  const dataUrlMatch = base64Str.match(/^data:([^;]+);base64,(.+)$/);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    base64Str = dataUrlMatch[2];
  }

  if (ALLOWED_MIME_TYPES.indexOf(mimeType) === -1) {
    throw createAppError_('UNSUPPORTED_FILE_TYPE', 'Format file nota harus JPG, PNG, WebP, atau PDF.');
  }

  const decodedBytes = Utilities.base64Decode(base64Str);
  if (decodedBytes.length > MAX_UPLOAD_BYTES) {
    throw createAppError_('FILE_TOO_LARGE', 'Ukuran file nota melebihi batas maksimum 5 MB.');
  }

  const extMap = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf'
  };
  const ext = extMap[mimeType] || 'jpg';
  const rawName = String(notaFile.fileName || 'nota').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeName =
    (prefixId ? prefixId + '_' : '') +
    Utilities.formatDate(new Date(), TIMEZONE, 'yyyyMMdd_HHmmss') +
    '_' +
    rawName.slice(0, 40) +
    '.' +
    ext;

  const folder = resolveNotaFolder_(ss, configMap, configRowMap);
  const blob = Utilities.newBlob(decodedBytes, mimeType, safeName);
  const file = folder.createFile(blob);

  const shareMode = String(configMap.nota_drive_publik || 'LINK').toUpperCase();
  if (shareMode !== 'PRIVATE') {
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (shareErr) {
      try {
        file.setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW);
      } catch (domainErr) {
        // Gunakan link default jika kebijakan domain membatasi sharing
      }
    }
  } else {
    try {
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (privErr) {
      // Abaikan jika sudah private secara default
    }
  }

  const fileId = file.getId();
  return {
    fileId: fileId,
    fileName: file.getName(),
    fileUrl: 'https://drive.google.com/file/d/' + fileId + '/view',
    thumbnailUrl: 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1200'
  };
}

function resolveNotaFolder_(ss, configMap, configRowMap) {
  const configuredId = String(configMap.drive_folder_id_nota || '').trim();
  if (configuredId) {
    try {
      const existingFolder = DriveApp.getFolderById(configuredId);
      if (existingFolder && !existingFolder.isTrashed()) {
        return existingFolder;
      }
    } catch (err) {
      // Lanjut buat folder baru jika ID tidak valid
    }
  }

  const folderName = APP_NAME + ' - Bukti Nota';
  const matches = DriveApp.getFoldersByName(folderName);
  const folder = matches.hasNext() ? matches.next() : DriveApp.createFolder(folderName);
  const newId = folder.getId();
  setConfigValue_(ss, configRowMap, 'drive_folder_id_nota', newId);
  configMap.drive_folder_id_nota = newId;
  return folder;
}

function trashDriveFileByUrl_(url) {
  const s = String(url || '').trim();
  if (!s) return;
  const m = s.match(/\/d\/([a-zA-Z0-9_-]{10,})/) || s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (!m) return;
  try {
    DriveApp.getFileById(m[1]).setTrashed(true);
  } catch (err) {
    // Abaikan jika file sudah dihapus atau bukan milik akun skrip
  }
}

function notifyWaliKelasEmail_(configMap, subjectSuffix, detailLines) {
  const email = String(configMap.email_wali_kelas || '').trim();
  if (!email || email.indexOf('@') === -1) return;
  try {
    const sekolah = String(configMap.nama_sekolah || APP_NAME).trim();
    const kelas = String(configMap.nama_kelas || '').trim();
    MailApp.sendEmail({
      to: email,
      subject: '[' + APP_NAME + ' ' + kelas + '] ' + subjectSuffix,
      body:
        'Pemberitahuan Otomatis Sistem Kas Kelas ' +
        sekolah +
        ' (' +
        kelas +
        '):\n\n' +
        (detailLines || []).join('\n') +
        '\n\nSilakan buka aplikasi E-KasKelas pada menu Audit Wali Kelas untuk meninjau transaksi.'
    });
  } catch (mailErr) {
    // Abaikan jika kuota email habis atau izin MailApp belum diberikan
  }
}

function protectSheetWarningOnly_(sheet, description) {
  try {
    const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    if (!protections || protections.length === 0) {
      const p = sheet.protect().setDescription(description);
      p.setWarningOnly(true);
    }
  } catch (protErr) {
    // Abaikan jika akun tidak mengizinkan proteksi sheet
  }
}

function assertNotPeriodLocked_(configMap, auth, tanggalStr, label) {
  if (auth && auth.role === 'Wali Kelas') return;
  const lockDate = String(configMap.tanggal_kunci_buku || '').trim();
  const txDate = String(tanggalStr || '').trim();
  if (lockDate && /^\d{4}-\d{2}-\d{2}$/.test(lockDate) && txDate && txDate <= lockDate) {
    throw createAppError_(
      'PERIOD_LOCKED',
      label +
        ' (' +
        txDate +
        ') berada pada periode buku yang sudah dikunci Wali Kelas (s.d. ' +
        lockDate +
        ').'
    );
  }
}

function assertSufficientWalletBalance_(configMap, rawIuran, rawKas, metode, nominal, excludeKasId) {
  const filteredKas = excludeKasId
    ? (rawKas || []).filter(function (k) {
        return String(k.kasId) !== String(excludeKasId);
      })
    : rawKas || [];
  const snap = computeSummaryAndStudents_(configMap, [], rawIuran || [], filteredKas).summary;
  const available = metode === 'Transfer-QRIS' ? snap.saldoNonTunai : snap.saldoTunai;
  if (nominal > available) {
    const dompetLabel = metode === 'Transfer-QRIS' ? 'Rekening / Transfer-QRIS' : 'Kas Tunai (Fisik)';
    throw createAppError_(
      'INSUFFICIENT_BALANCE',
      'Saldo ' +
        dompetLabel +
        ' tidak mencukupi (tersedia Rp ' +
        Math.max(0, available).toLocaleString('id-ID') +
        ', dibutuhkan Rp ' +
        nominal.toLocaleString('id-ID') +
        '). Lakukan Mutasi Antar-Dompet atau centang opsi Dana Talangan.'
    );
  }
}

/* ============================================================================
 * OTENTIKASI TOKEN, ANTI BRUTE-FORCE, LOCKING, & AUDIT LOG CEPAT
 * ============================================================================ */

function hashPin_(ss, rawPin) {
  const clean = String(rawPin || '').trim();
  if (!clean) return '';
  const salt = ss && ss.getId ? ss.getId() : 'ekaskelas';
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    salt + ':' + clean,
    Utilities.Charset.UTF_8
  );
  const hex = digest
    .map(function (b) {
      const v = b < 0 ? b + 256 : b;
      return ('0' + v.toString(16)).slice(-2);
    })
    .join('');
  return 'sha256:' + hex;
}

function verifyPinMatch_(ss, storedVal, inputPin) {
  const stored = String(storedVal || '').trim();
  const cleanInput = String(inputPin || '').trim();
  if (!stored || !cleanInput) return false;
  if (stored.indexOf('sha256:') === 0) {
    return hashPin_(ss, cleanInput) === stored;
  }
  return stored === cleanInput;
}

function maskEmail_(email) {
  const parts = String(email || '').split('@');
  if (parts.length !== 2) return '';
  const name = parts[0];
  return (name.slice(0, 2) || '*') + '***@' + parts[1];
}

function handleRequestPasswordReset_(ss, configMap, payload) {
  const roleChoice = String(payload.role || 'Wali Kelas').trim();
  if (roleChoice !== 'Wali Kelas') {
    return {
      sent: false,
      manualRequired: true,
      message:
        'Password Bendahara hanya dapat direset oleh Wali Kelas melalui menu Pengaturan Akun -> Manajemen Keamanan Akun (setelah Wali Kelas masuk).'
    };
  }

  const emailWali = String(configMap.email_wali_kelas || '').trim();
  if (!emailWali || emailWali.indexOf('@') === -1) {
    return {
      sent: false,
      manualRequired: true,
      message:
        'Email pemulihan Wali Kelas belum diisi di Pengaturan. Buka file Google Sheets Anda -> tab Config_Pengaturan -> ubah langsung kolom value pada baris pin_wali_kelas.'
    };
  }

  const cache = CacheService.getScriptCache();
  if (cache && cache.get('ekas_otp_cooldown')) {
    throw createAppError_(
      'RATE_LIMIT',
      'Kode reset baru saja dikirim. Tunggu 2 menit sebelum meminta kode baru.'
    );
  }

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  if (cache) {
    cache.put('ekas_reset_otp', hashPin_(ss, otp), 900);
    cache.put('ekas_otp_cooldown', '1', 120);
  }

  MailApp.sendEmail({
    to: emailWali,
    subject: '[E-KasKelas] Kode Reset Password Wali Kelas (' + (configMap.nama_kelas || 'Kelas') + ')',
    body:
      'Halo ' +
      (configMap.wali_kelas || 'Wali Kelas') +
      ',\n\nKode OTP reset password Wali Kelas E-KasKelas (' +
      (configMap.nama_sekolah || '') +
      ' - ' +
      (configMap.nama_kelas || '') +
      ') adalah:\n\n  ' +
      otp +
      '\n\nKode ini berlaku 15 menit. Jika Anda tidak merasa meminta reset password, abaikan email ini.'
  });

  return {
    sent: true,
    emailMasked: maskEmail_(emailWali),
    message: 'Kode OTP reset password 6 digit telah dikirim ke email Wali Kelas (' + maskEmail_(emailWali) + ').'
  };
}

function handleConfirmPasswordReset_(ss, configRead, payload) {
  return withScriptLock_(function () {
    const otp = String(payload.otp || '').trim();
    const newPin = String(payload.newPin || '').trim();
    if (!otp || otp.length < 6) {
      throw createAppError_('VALIDATION_ERROR', 'Masukkan kode OTP 6 digit dari email Wali Kelas.');
    }
    if (!newPin || newPin.length < 4) {
      throw createAppError_('VALIDATION_ERROR', 'Password baru minimal 4 karakter.');
    }

    const cache = CacheService.getScriptCache();
    const storedOtpHash = cache ? cache.get('ekas_reset_otp') : '';
    if (!storedOtpHash || storedOtpHash !== hashPin_(ss, otp)) {
      throw createAppError_('OTP_INVALID', 'Kode OTP salah atau sudah kedaluwarsa (berlaku 15 menit).');
    }

    if (
      verifyPinMatch_(ss, configRead.map.pin_bendahara, newPin) ||
      verifyPinMatch_(ss, configRead.map.pin_bendahara_2, newPin)
    ) {
      throw createAppError_('VALIDATION_ERROR', 'Password baru tidak boleh sama dengan password Bendahara.');
    }

    setConfigValue_(ss, configRead.rowMap, 'pin_wali_kelas', hashPin_(ss, newPin));
    if (cache) {
      cache.remove('ekas_reset_otp');
      cache.remove('ekas_auth_lock');
      cache.remove('ekas_auth_fails');
    }

    appendAuditLog_(
      ss,
      'Pemulihan Email OTP',
      'PASSWORD_RESET_OTP',
      SHEETS.CONFIG,
      { pin_wali_kelas: '***REDACTED***' },
      { pin_wali_kelas: '***RESET***' },
      'Reset password Wali Kelas melalui OTP email'
    );

    return { reset: true, message: 'Password Wali Kelas berhasil diperbarui. Silakan masuk dengan password baru.' };
  });
}

function authenticatePin_(ss, configMap, pin) {
  if (!pin) {
    throw createAppError_('AUTH_REQUIRED', 'Password / PIN pengurus wajib dimasukkan.');
  }

  const pinBendahara1 = String(configMap.pin_bendahara || '').trim();
  const pinBendahara2 = String(configMap.pin_bendahara_2 || '').trim();
  const pinWaliKelas = String(configMap.pin_wali_kelas || '').trim();

  if (verifyPinMatch_(ss, pinBendahara1, pin)) {
    const nama = String(configMap.bendahara || '').trim();
    const hasSecond = Boolean(pinBendahara2 || String(configMap.bendahara_2 || '').trim());
    const prefix = hasSecond ? 'Bendahara 1' : 'Bendahara';
    return {
      role: 'Bendahara',
      subRole: 'Bendahara 1',
      actorLabel: nama ? prefix + ' (' + nama + ')' : prefix
    };
  }

  if (verifyPinMatch_(ss, pinBendahara2, pin)) {
    const nama2 = String(configMap.bendahara_2 || '').trim();
    return {
      role: 'Bendahara',
      subRole: 'Bendahara 2',
      actorLabel: nama2 ? 'Bendahara 2 (' + nama2 + ')' : 'Bendahara 2'
    };
  }

  if (verifyPinMatch_(ss, pinWaliKelas, pin)) {
    const nama = String(configMap.wali_kelas || '').trim();
    return {
      role: 'Wali Kelas',
      subRole: 'Wali Kelas',
      actorLabel: nama ? 'Wali Kelas (' + nama + ')' : 'Wali Kelas'
    };
  }

  throw createAppError_('AUTH_INVALID', 'Password / PIN tidak valid. Periksa kembali akun dan sandi Anda.');
}

function authenticatePinWithRateLimit_(ss, configMap, pin) {
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (e) {}

  if (cache && cache.get('ekas_auth_lock')) {
    throw createAppError_(
      'AUTH_LOCKED',
      'Terlalu banyak percobaan login gagal (5x). Demi keamanan, login dikunci sementara selama 5 menit.'
    );
  }

  try {
    const auth = authenticatePin_(ss, configMap, pin);
    if (cache) cache.remove('ekas_auth_fails');
    return auth;
  } catch (err) {
    if (err && err.code === 'AUTH_INVALID' && cache) {
      const fails = (parseInt(cache.get('ekas_auth_fails') || '0', 10) || 0) + 1;
      cache.put('ekas_auth_fails', String(fails), 300);
      if (fails >= 5) {
        cache.put('ekas_auth_lock', 'LOCKED', 300);
        throw createAppError_(
          'AUTH_LOCKED',
          'Password / PIN salah 5 kali berturut-turut. Akses login dikunci selama 5 menit.'
        );
      }
    }
    throw err;
  }
}

function issueSessionToken_(auth) {
  const token = Utilities.getUuid() + '-' + Utilities.getUuid();
  try {
    CacheService.getScriptCache().put('ekas_sess_' + token, JSON.stringify(auth), 21600);
  } catch (e) {}
  return token;
}

function revokeSessionToken_(token) {
  if (!token) return;
  try {
    CacheService.getScriptCache().remove('ekas_sess_' + token);
  } catch (e) {}
}

function authenticateRequest_(ss, configMap, pin, token) {
  if (token) {
    try {
      const cache = CacheService.getScriptCache();
      const cached = cache.get('ekas_sess_' + token);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && parsed.role) {
          cache.put('ekas_sess_' + token, cached, 21600);
          return parsed;
        }
      }
    } catch (e) {}
  }
  return authenticatePinWithRateLimit_(ss, configMap, pin);
}

function requireRole_(auth, allowedRoles) {
  if (!auth || allowedRoles.indexOf(auth.role) === -1) {
    throw createAppError_(
      'FORBIDDEN',
      'Peran "' + (auth ? auth.role : 'Publik') + '" tidak memiliki izin untuk aksi ini.'
    );
  }
}

function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } catch (err) {
    if (err && err.message && err.message.indexOf('Lock timeout') !== -1) {
      throw createAppError_(
        'LOCK_TIMEOUT',
        'Server sedang memproses transaksi lain. Silakan coba beberapa detik lagi.'
      );
    }
    throw err;
  } finally {
    try {
      lock.releaseLock();
    } catch (releaseErr) {
      // Abaikan jika belum diakuisisi
    }
  }
}

function appendAuditLog_(ss, aktor, aksi, targetTabel, dataLama, dataBaru, alasan) {
  const sheet = ss.getSheetByName(SHEETS.AUDIT);
  let nextNum = 0;
  try {
    const props = PropertiesService.getScriptProperties();
    const savedNum = parseInt(props.getProperty('LAST_AUDIT_LOG_NUM') || '0', 10);
    const lastRow = sheet.getLastRow();
    if (savedNum > 0 && lastRow > 1) {
      nextNum = savedNum + 1;
    } else {
      const rows = readSheetObjects_(sheet, [], ['timestamp']);
      nextNum = extractMaxIdNumber_(rows, 'logId', 'LOG') + 1;
    }
    props.setProperty('LAST_AUDIT_LOG_NUM', String(nextNum));
  } catch (propErr) {
    const rows = readSheetObjects_(sheet, [], ['timestamp']);
    nextNum = extractMaxIdNumber_(rows, 'logId', 'LOG') + 1;
  }

  const logId = 'LOG-' + padNumber_(nextNum, 5);
  const timestamp = nowIso_();

  const row = [
    logId,
    timestamp,
    String(aktor || 'Sistem'),
    String(aksi || ''),
    String(targetTabel || ''),
    dataLama ? JSON.stringify(dataLama) : '-',
    dataBaru ? JSON.stringify(dataBaru) : '-',
    String(alasan || '-').trim()
  ];

  appendRowWithTextFormat_(sheet, row, TEXT_COLUMN_INDICES[SHEETS.AUDIT]);
}

function getSpreadsheet_() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;

  const propId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (propId) return SpreadsheetApp.openById(propId);

  throw createAppError_(
    'SPREADSHEET_NOT_FOUND',
    'Spreadsheet tidak ditemukan. Kaitkan skrip pada Google Spreadsheet atau atur Script Property SPREADSHEET_ID.'
  );
}

function ensureDatabaseReady_(ss) {
  const required = [
    SHEETS.CONFIG,
    SHEETS.SISWA,
    SHEETS.IURAN,
    SHEETS.KAS,
    SHEETS.AUDIT
  ];
  const existingNames = {};
  ss.getSheets().forEach(function (sh) {
    existingNames[sh.getName()] = true;
  });
  const missing = required.filter(function (name) {
    return !existingNames[name];
  });
  if (missing.length > 0) {
    throw createAppError_(
      'DATABASE_NOT_INITIALIZED',
      'Tab database belum lengkap (' +
        missing.join(', ') +
        '). Jalankan fungsi setupDatabase() terlebih dahulu di Apps Script Editor.'
    );
  }
}

function readConfigMap_(ss) {
  const sheet = ss.getSheetByName(SHEETS.CONFIG);
  const values = sheet.getDataRange().getValues();
  const map = {};
  const rowMap = {};

  for (let i = 1; i < values.length; i += 1) {
    const key = String(values[i][0] || '').trim();
    if (!key) continue;
    const rawVal = values[i][1];
    map[key] = rawVal === null || rawVal === undefined ? '' : String(rawVal).trim();
    rowMap[key] = i + 1;
  }

  return { map: map, rowMap: rowMap };
}

function setConfigValue_(ss, rowMap, key, value) {
  const sheet = ss.getSheetByName(SHEETS.CONFIG);
  const strVal = String(value === undefined || value === null ? '' : value);
  if (Object.prototype.hasOwnProperty.call(rowMap, key)) {
    const rowIdx = rowMap[key];
    const cell = sheet.getRange(rowIdx, 2);
    cell.setNumberFormat('@');
    cell.setValue(strVal);
  } else {
    appendRowWithTextFormat_(sheet, [key, strVal], TEXT_COLUMN_INDICES[SHEETS.CONFIG]);
    rowMap[key] = sheet.getLastRow();
  }
}

function readSheetObjects_(sheet, dateFields, timestampFields) {
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];

  const headers = values[0].map(function (h) {
    return String(h || '').trim();
  });

  const dateSet = {};
  (dateFields || []).forEach(function (f) {
    dateSet[f] = true;
  });

  const tsSet = {};
  (timestampFields || []).forEach(function (f) {
    tsSet[f] = true;
  });

  const results = [];
  for (let r = 1; r < values.length; r += 1) {
    const rowArr = values[r];
    const isBlankRow = rowArr.every(function (cell) {
      return cell === '' || cell === null || cell === undefined;
    });
    if (isBlankRow) continue;

    const obj = { _rowIndex: r + 1 };
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) continue;
      let val = rowArr[c];

      if (dateSet[key]) val = formatDateValue_(val);
      else if (tsSet[key]) val = formatTimestampValue_(val);
      else if (val instanceof Date) val = formatTimestampValue_(val);

      obj[key] = val;
    }
    results.push(obj);
  }

  return results;
}

function appendRowWithTextFormat_(sheet, rowValues, textColIndices) {
  const nextRow = sheet.getLastRow() + 1;
  const range = sheet.getRange(nextRow, 1, 1, rowValues.length);
  (textColIndices || []).forEach(function (colIdx) {
    if (colIdx >= 1 && colIdx <= rowValues.length) {
      sheet.getRange(nextRow, colIdx).setNumberFormat('@');
    }
  });
  range.setValues([rowValues]);
}

function batchAppendWithTextFormat_(sheet, rowsMatrix, textColIndices) {
  if (!rowsMatrix || rowsMatrix.length === 0) return;
  const startRow = sheet.getLastRow() + 1;
  const numRows = rowsMatrix.length;
  const numCols = rowsMatrix[0].length;

  (textColIndices || []).forEach(function (colIdx) {
    if (colIdx >= 1 && colIdx <= numCols) {
      sheet.getRange(startRow, colIdx, numRows, 1).setNumberFormat('@');
    }
  });

  sheet.getRange(startRow, 1, numRows, numCols).setValues(rowsMatrix);
}

function updateRowWithTextFormat_(sheet, rowIndex, rowValues, textColIndices) {
  const range = sheet.getRange(rowIndex, 1, 1, rowValues.length);
  (textColIndices || []).forEach(function (colIdx) {
    if (colIdx >= 1 && colIdx <= rowValues.length) {
      sheet.getRange(rowIndex, colIdx).setNumberFormat('@');
    }
  });
  range.setValues([rowValues]);
}

function styleHeaderRow_(sheet, numCols) {
  sheet.setFrozenRows(1);
  sheet
    .getRange(1, 1, 1, numCols)
    .setBackground('#0F172A')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 32);
}

function applySheetFormats_(sheet, sheetName) {
  const textCols = TEXT_COLUMN_INDICES[sheetName] || [];
  const maxRows = Math.max(sheet.getMaxRows(), 50);
  textCols.forEach(function (colIdx) {
    sheet.getRange(2, colIdx, maxRows - 1, 1).setNumberFormat('@');
  });

  if (sheetName === SHEETS.CONFIG) {
    sheet.setColumnWidth(1, 210);
    sheet.setColumnWidth(2, 320);
  } else if (sheetName === SHEETS.SISWA) {
    sheet.setColumnWidth(1, 100);
    sheet.setColumnWidth(2, 130);
    sheet.setColumnWidth(3, 230);
    sheet.setColumnWidth(4, 80);
    sheet.setColumnWidth(5, 140);
    sheet.setColumnWidth(6, 115);
    sheet.setColumnWidth(7, 110);
    sheet.setColumnWidth(8, 120);
    sheet.setColumnWidth(9, 180);
  } else if (sheetName === SHEETS.IURAN) {
    sheet.setColumnWidth(1, 115);
    sheet.setColumnWidth(2, 115);
    sheet.setColumnWidth(3, 105);
    sheet.setColumnWidth(4, 130);
    sheet.setColumnWidth(5, 135);
    sheet.setColumnWidth(6, 230);
    sheet.setColumnWidth(7, 180);
    sheet.setColumnWidth(8, 185);
  } else if (sheetName === SHEETS.KAS) {
    sheet.setColumnWidth(1, 115);
    sheet.setColumnWidth(2, 115);
    sheet.setColumnWidth(3, 135);
    sheet.setColumnWidth(4, 155);
    sheet.setColumnWidth(5, 250);
    sheet.setColumnWidth(6, 125);
    sheet.setColumnWidth(7, 135);
    sheet.setColumnWidth(8, 240);
    sheet.setColumnWidth(9, 115);
    sheet.setColumnWidth(10, 220);
    sheet.setColumnWidth(11, 180);
    sheet.setColumnWidth(12, 185);
  } else if (sheetName === SHEETS.AUDIT) {
    sheet.setColumnWidth(1, 115);
    sheet.setColumnWidth(2, 185);
    sheet.setColumnWidth(3, 180);
    sheet.setColumnWidth(4, 150);
    sheet.setColumnWidth(5, 145);
    sheet.setColumnWidth(6, 250);
    sheet.setColumnWidth(7, 250);
    sheet.setColumnWidth(8, 240);
  } else if (sheetName === SHEETS.ARSIP) {
    sheet.setColumnWidth(1, 145);
    sheet.setColumnWidth(2, 120);
    sheet.setColumnWidth(3, 100);
    sheet.setColumnWidth(4, 185);
    sheet.setColumnWidth(5, 180);
    sheet.setColumnWidth(6, 300);
    sheet.setColumnWidth(7, 300);
    sheet.setColumnWidth(8, 300);
  }
}

function ensureArsipSheet_(ss) {
  let sheet = ss.getSheetByName(SHEETS.ARSIP);
  if (!sheet) {
    sheet = ss.insertSheet(SHEETS.ARSIP);
    const headers = HEADERS[SHEETS.ARSIP];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    styleHeaderRow_(sheet, headers.length);
    applySheetFormats_(sheet, SHEETS.ARSIP);
    protectSheetWarningOnly_(sheet, 'Arsip E-KasKelas (Arsip_Semester) — Edit lewat aplikasi');
  }
  return sheet;
}

function readArchivesList_(ss) {
  const sheet = ss.getSheetByName(SHEETS.ARSIP);
  if (!sheet || sheet.getLastRow() <= 1) return [];
  const rows = readSheetObjects_(sheet, [], ['closedAt']);
  return rows
    .map(stripInternalFields_)
    .map(function (r) {
      let summary = {};
      let iuran = [];
      let kas = [];
      try {
        summary = JSON.parse(r.summaryJson || '{}');
      } catch (e) {}
      try {
        iuran = JSON.parse(r.iuranJson || '[]');
      } catch (e) {}
      try {
        kas = JSON.parse(r.kasJson || '[]');
      } catch (e) {}
      return {
        arsipId: r.arsipId,
        tahun_ajaran: r.tahunAjaran,
        semester: r.semester,
        closedAt: r.closedAt,
        closedBy: r.closedBy,
        summary: summary,
        iuran: Array.isArray(iuran) ? iuran : [],
        kas: Array.isArray(kas) ? kas : []
      };
    })
    .reverse();
}

/* ============================================================================
 * HELPER VALIDASI, FORMATTING, & JSON RESPONSE
 * ============================================================================ */

function parsePostBody_(e) {
  if (e && e.postData && e.postData.contents) {
    try {
      return JSON.parse(e.postData.contents);
    } catch (parseErr) {
      throw createAppError_('INVALID_JSON', 'Body JSON tidak valid.');
    }
  }
  if (e && e.parameter && e.parameter.payload) {
    try {
      return JSON.parse(e.parameter.payload);
    } catch (paramErr) {
      throw createAppError_('INVALID_JSON', 'Parameter payload JSON tidak valid.');
    }
  }
  return (e && e.parameter) || {};
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function errorToResponse_(err) {
  return jsonResponse_({
    ok: false,
    code: (err && err.code) || 'INTERNAL_ERROR',
    error: (err && err.message) || 'Terjadi kesalahan pada server Google Apps Script.'
  });
}

function createAppError_(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function findRowByKey_(rows, keyField, targetVal) {
  const target = String(targetVal || '').trim();
  for (let i = 0; i < rows.length; i += 1) {
    if (String(rows[i][keyField] || '').trim() === target) {
      return rows[i];
    }
  }
  return null;
}

function extractMaxIdNumber_(rows, idField, prefix) {
  const re = new RegExp('^' + prefix + '-(\\d+)$');
  let maxNum = 0;
  rows.forEach(function (r) {
    const match = String(r[idField] || '').trim().match(re);
    if (match) {
      const n = parseInt(match[1], 10);
      if (!isNaN(n) && n > maxNum) maxNum = n;
    }
  });
  return maxNum;
}

function generateNextId_(rows, idField, prefix, padLen) {
  return prefix + '-' + padNumber_(extractMaxIdNumber_(rows, idField, prefix) + 1, padLen);
}

function padNumber_(num, size) {
  let s = String(num);
  while (s.length < size) s = '0' + s;
  return s;
}

function rowToObject_(headers, rowValues) {
  const obj = {};
  for (let i = 0; i < headers.length; i += 1) {
    obj[headers[i]] = rowValues[i];
  }
  return obj;
}

function stripInternalFields_(obj) {
  const clean = {};
  Object.keys(obj).forEach(function (k) {
    if (k.charAt(0) !== '_') clean[k] = obj[k];
  });
  return clean;
}

function requireNonEmptyString_(val, fieldLabel) {
  const s = String(val === undefined || val === null ? '' : val).trim();
  if (!s) throw createAppError_('VALIDATION_ERROR', fieldLabel + ' wajib diisi.');
  return s;
}

function parsePositiveNumber_(val, fieldLabel) {
  const num = Number(val);
  if (!isFinite(num) || isNaN(num) || num <= 0) {
    throw createAppError_('VALIDATION_ERROR', fieldLabel + ' harus berupa angka lebih dari 0.');
  }
  return Math.round(num);
}

function parseNonNegativeNumber_(val, fieldLabel) {
  const num = Number(val);
  if (!isFinite(num) || isNaN(num) || num < 0) {
    throw createAppError_('VALIDATION_ERROR', fieldLabel + ' harus berupa angka 0 atau lebih.');
  }
  return Math.round(num);
}

function normalizeDigitsString_(val) {
  return String(val === undefined || val === null ? '' : val).replace(/\D/g, '');
}

function normalizeWaNumber_(val) {
  const digits = normalizeDigitsString_(val);
  if (!digits) return '';
  if (digits.indexOf('62') === 0) return '0' + digits.slice(2);
  if (digits.charAt(0) === '8') return '0' + digits;
  return digits;
}

function normalizeDateInput_(val) {
  if (!val) return todayDate_();
  if (val instanceof Date) return Utilities.formatDate(val, TIMEZONE, 'yyyy-MM-dd');
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) return Utilities.formatDate(parsed, TIMEZONE, 'yyyy-MM-dd');
  throw createAppError_('VALIDATION_ERROR', 'Format tanggal harus YYYY-MM-DD.');
}

function formatDateValue_(val) {
  if (val === undefined || val === null || val === '') return '';
  if (val instanceof Date) return Utilities.formatDate(val, TIMEZONE, 'yyyy-MM-dd');
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s.slice(0, 10);
  return s;
}

function formatTimestampValue_(val) {
  if (val === undefined || val === null || val === '') return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
  }
  return String(val).trim();
}

function todayDate_() {
  return Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd');
}

function nowIso_() {
  return Utilities.formatDate(new Date(), TIMEZONE, "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function normalizeOptionalHttpUrl_(val) {
  const s = String(val === undefined || val === null ? '' : val).trim();
  if (!s) return '';
  if (!/^https?:\/\/\S+$/i.test(s)) {
    throw createAppError_('VALIDATION_ERROR', 'URL bukti nota harus berupa tautan http:// atau https://.');
  }
  return s;
}
