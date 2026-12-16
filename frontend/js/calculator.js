/**
 * ============================================================================
 * E-KAS KELAS — KALKULATOR AKUNTANSI, FORMATTER, & GENERATOR WA SMA/SMK
 * ============================================================================
 */

const BULAN_INDO_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
];

const BULAN_INDO_LONG = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export function escapeHtml(str) {
  return String(str === undefined || str === null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatRupiah(amount, withPrefix = true) {
  const num = Math.round(Number(amount) || 0);
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('id-ID');
  const sign = num < 0 ? '-' : '';
  return withPrefix ? `${sign}Rp ${formatted}` : `${sign}${formatted}`;
}

export function formatCompactRupiah(amount) {
  const num = Number(amount) || 0;
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1000000) {
    const jt = (abs / 1000000).toFixed(1).replace(/\.0$/, '').replace('.', ',');
    return `${sign}Rp ${jt}jt`;
  }
  if (abs >= 1000) {
    return `${sign}Rp ${Math.round(abs / 1000)}rb`;
  }
  return `${sign}Rp ${abs}`;
}

export function formatTanggalIndo(isoDate, shortMonth = true) {
  const s = String(isoDate || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return s || '-';
  const monthIdx = parseInt(m[2], 10) - 1;
  const list = shortMonth ? BULAN_INDO_SHORT : BULAN_INDO_LONG;
  return `${parseInt(m[3], 10)} ${list[monthIdx] || m[2]} ${m[1]}`;
}

export function formatTimestampIndo(isoTs) {
  const s = String(isoTs || '').trim();
  if (!s) return '-';
  const datePart = formatTanggalIndo(s.slice(0, 10), true);
  const timeMatch = s.match(/T(\d{2}):(\d{2})/);
  if (!timeMatch) return datePart;
  return `${datePart}, ${timeMatch[1]}:${timeMatch[2]} WIB`;
}

export function getMonthLabelIndo(ym) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym || '-';
  const monthIdx = parseInt(m[2], 10) - 1;
  return `${BULAN_INDO_SHORT[monthIdx] || m[2]} ${m[1]}`;
}

export function todayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Riwayat tarif mingguan (agar perubahan tarif tidak berlaku surut).
 * Format JSON: [{"mulai":1,"tarif":5000},{"mulai":9,"tarif":10000}]
 */
export function parseTariffHistory(json, defaultTarif) {
  const base = Math.max(0, Number(defaultTarif) || 0);
  if (!json) return [{ mulai: 1, tarif: base }];
  try {
    const parsed = typeof json === 'string' ? JSON.parse(json) : json;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .map((it) => ({
          mulai: Math.max(1, Number(it.mulai) || 1),
          tarif: Math.max(0, Number(it.tarif) || 0)
        }))
        .sort((a, b) => a.mulai - b.mulai);
    }
  } catch (err) {
    // Abaikan JSON rusak
  }
  return [{ mulai: 1, tarif: base }];
}

export function getTarifForWeek(week, history, fallbackTarif) {
  let active = Math.max(0, Number(fallbackTarif) || 0);
  (history || []).forEach((h) => {
    if (week >= h.mulai) active = h.tarif;
  });
  return active;
}

export function computeObligation(mingguMulai, mingguAktif, history, fallbackTarif) {
  let sum = 0;
  for (let w = Math.max(1, mingguMulai); w <= mingguAktif; w += 1) {
    sum += getTarifForWeek(w, history, fallbackTarif);
  }
  return sum;
}

/**
 * Grid minggu per siswa untuk menu Centang Kas Mingguan.
 * Setiap minggu punya nominal tarif sendiri & status terbayar (alokasi berurutan).
 */
export function buildStudentWeekGrid(student, config) {
  const tarif = Math.max(0, Number(config?.tarif_mingguan) || 0);
  const mingguAktif = Math.max(0, Number(config?.minggu_aktif) || 0);
  const history = parseTariffHistory(config?.riwayat_tarif_json, tarif);
  const isExempt = student.status === 'Dispensasi' || student.status === 'Pindah';
  const mingguMulai = Math.max(1, Number(student.mingguMulai) || 1);
  const totalBayar = Math.max(0, Number(student.totalBayar) || 0);

  const weeks = [];
  let cumulative = 0;
  let paidThrough = mingguMulai - 1;
  if (!isExempt) {
    for (let w = mingguMulai; w <= mingguAktif; w += 1) {
      const t = getTarifForWeek(w, history, tarif);
      cumulative += t;
      const paid = totalBayar >= cumulative;
      if (paid) paidThrough = w;
      weeks.push({ week: w, tarif: t, cumulative, paid });
    }
  }
  return { weeks, paidThrough, mingguMulai, mingguAktif, isExempt, totalBayar };
}

/** Nominal yang harus disetor agar lunas sampai minggu tertentu. */
export function computeCheckNominal(student, targetWeek, config) {
  const grid = buildStudentWeekGrid(student, config);
  const cell = grid.weeks.find((w) => w.week === targetWeek);
  if (!cell) return 0;
  return Math.max(0, cell.cumulative - grid.totalBayar);
}

/**
 * Menghitung kewajiban siswa dengan memperhitungkan mingguMulai (siswa pindahan masuk)
 * dan riwayat tarif (perubahan tarif tidak berlaku surut).
 */
export function calculateStudentDues(student, iuranList, config) {
  const tarif = Math.max(0, Number(config?.tarif_mingguan) || 0);
  const mingguAktif = Math.max(0, Number(config?.minggu_aktif) || 0);
  const isExempt = student.status === 'Dispensasi' || student.status === 'Pindah';
  const mingguMulai = Math.max(1, Number(student.mingguMulai) || 1);
  const mingguWajib = isExempt ? 0 : Math.max(0, mingguAktif - mingguMulai + 1);
  const history = parseTariffHistory(config?.riwayat_tarif_json, tarif);
  const kewajibanTotal = isExempt
    ? 0
    : computeObligation(mingguMulai, mingguAktif, history, tarif);

  const totalBayar = (iuranList || []).reduce((acc, tx) => {
    if (String(tx.studentId || '').trim() === String(student.studentId || '').trim()) {
      return acc + Math.max(0, Number(tx.nominalBayar) || 0);
    }
    return acc;
  }, 0);

  const mingguTerbayar = tarif > 0 ? Math.floor(totalBayar / tarif) : 0;
  const cicilanTerkumpul = tarif > 0 ? totalBayar % tarif : 0;
  const sisaCicilan =
    !isExempt && cicilanTerkumpul > 0 && totalBayar < kewajibanTotal
      ? tarif - cicilanTerkumpul
      : 0;
  const tunggakanNominal = isExempt ? 0 : Math.max(0, kewajibanTotal - totalBayar);
  const tunggakanMinggu = !isExempt && tarif > 0 ? Math.ceil(tunggakanNominal / tarif) : 0;
  const kelebihanBayar = isExempt ? 0 : Math.max(0, totalBayar - kewajibanTotal);

  let statusBayar = student.status;
  if (!isExempt) {
    if (tunggakanNominal === 0) statusBayar = 'Lunas';
    else if (tunggakanNominal < tarif) statusBayar = 'Kurang';
    else statusBayar = 'Menunggak';
  }

  return {
    mingguMulai,
    mingguWajib,
    totalBayar,
    kewajibanTotal,
    mingguTerbayar,
    cicilanTerkumpul,
    sisaCicilan,
    tunggakanNominal,
    tunggakanMinggu,
    kelebihanBayar,
    statusBayar
  };
}

/**
 * Pratinjau alokasi setoran iuran sebelum disimpan di Slide-Over Drawer.
 */
export function previewIuranAllocation(student, addNominal, config) {
  const tarif = Math.max(0, Number(config?.tarif_mingguan) || 0);
  const mingguAktif = Math.max(0, Number(config?.minggu_aktif) || 0);
  const isExempt = student.status === 'Dispensasi' || student.status === 'Pindah';
  const mingguMulai = Math.max(1, Number(student.mingguMulai) || 1);
  const mingguWajib = isExempt ? 0 : Math.max(0, mingguAktif - mingguMulai + 1);
  const kewajibanTotal = isExempt
    ? 0
    : computeObligation(
        mingguMulai,
        mingguAktif,
        parseTariffHistory(config?.riwayat_tarif_json, tarif),
        tarif
      );

  const nominalTambah = Math.max(0, Math.round(Number(addNominal) || 0));
  const totalBayarBefore = Math.max(0, Number(student.totalBayar) || 0);
  const totalBayarAfter = totalBayarBefore + nominalTambah;

  const mingguBefore = tarif > 0 ? Math.floor(totalBayarBefore / tarif) : 0;
  const mingguAfter = tarif > 0 ? Math.floor(totalBayarAfter / tarif) : 0;
  const deltaMinggu = Math.max(0, mingguAfter - mingguBefore);

  const cicilanTerkumpulAfter = tarif > 0 ? totalBayarAfter % tarif : 0;
  const sisaCicilanAfter =
    !isExempt && cicilanTerkumpulAfter > 0 && totalBayarAfter < kewajibanTotal
      ? tarif - cicilanTerkumpulAfter
      : 0;
  const tunggakanNominalAfter = isExempt
    ? 0
    : Math.max(0, kewajibanTotal - totalBayarAfter);
  const tunggakanMingguAfter =
    !isExempt && tarif > 0 ? Math.ceil(tunggakanNominalAfter / tarif) : 0;
  const kelebihanBayarAfter = isExempt
    ? 0
    : Math.max(0, totalBayarAfter - kewajibanTotal);

  let statusBayarAfter = student.status;
  if (!isExempt) {
    if (tunggakanNominalAfter === 0) statusBayarAfter = 'Lunas';
    else if (tunggakanNominalAfter < tarif) statusBayarAfter = 'Kurang';
    else statusBayarAfter = 'Menunggak';
  }

  let allocationSummaryText = 'Masukkan nominal pembayaran untuk melihat hasil alokasi.';
  if (nominalTambah > 0) {
    if (isExempt) {
      allocationSummaryText = `Setoran sukarela ${formatRupiah(nominalTambah)} dicatat untuk siswa berstatus ${student.status}.`;
    } else if (tunggakanNominalAfter === 0 && kelebihanBayarAfter > 0) {
      allocationSummaryText = `Menjadi Lunas (${mingguAfter} dari ${mingguWajib} minggu wajib) dengan saldo di muka ${formatRupiah(kelebihanBayarAfter)}.`;
    } else if (tunggakanNominalAfter === 0) {
      allocationSummaryText = `Melunasi seluruh kewajiban (${mingguWajib} minggu wajib hingga minggu ke-${mingguAktif}).`;
    } else if (deltaMinggu > 0 && cicilanTerkumpulAfter > 0) {
      allocationSummaryText = `Menambah ${deltaMinggu} minggu penuh + cicilan ${formatRupiah(cicilanTerkumpulAfter)}; sisa tunggakan ${formatRupiah(tunggakanNominalAfter)}.`;
    } else if (deltaMinggu > 0) {
      allocationSummaryText = `Menambah ${deltaMinggu} minggu penuh (total ${mingguAfter}/${mingguWajib} minggu wajib); sisa tunggakan ${formatRupiah(tunggakanNominalAfter)}.`;
    } else {
      allocationSummaryText = `Masuk sebagai cicilan minggu berikutnya (${formatRupiah(cicilanTerkumpulAfter)}/${formatRupiah(tarif)}); sisa tunggakan ${formatRupiah(tunggakanNominalAfter)}.`;
    }
  }

  return {
    nominalTambah,
    totalBayarBefore,
    totalBayarAfter,
    mingguBefore,
    mingguAfter,
    mingguWajib,
    deltaMinggu,
    cicilanTerkumpulAfter,
    sisaCicilanAfter,
    tunggakanNominalAfter,
    tunggakanMingguAfter,
    kelebihanBayarAfter,
    statusBayarAfter,
    allocationSummaryText
  };
}

export function calculateCashOpname(summary) {
  const saldoTerverifikasi = Number(summary?.saldoTerverifikasi);
  const pendingTotal = Number(summary?.pendingPengeluaranTotal) || 0;
  const saldoTunai = Number(summary?.saldoTunai) || 0;
  const saldoNonTunai = Number(summary?.saldoNonTunai) || 0;
  const saldoTotal = Number(summary?.saldoTotal) || saldoTunai + saldoNonTunai;

  const positiveTunai = Math.max(0, saldoTunai);
  const positiveNonTunai = Math.max(0, saldoNonTunai);
  const sumPositive = positiveTunai + positiveNonTunai;

  const proporsiTunaiPct =
    sumPositive > 0 ? Math.round((positiveTunai / sumPositive) * 1000) / 10 : 50;
  const proporsiNonTunaiPct =
    sumPositive > 0 ? Math.round((100 - proporsiTunaiPct) * 10) / 10 : 50;

  return {
    saldoAwalTunai: Number(summary?.saldoAwalTunai) || 0,
    saldoAwalNonTunai: Number(summary?.saldoAwalNonTunai) || 0,
    iuranTunai: Number(summary?.iuranTunai) || 0,
    iuranNonTunai: Number(summary?.iuranNonTunai) || 0,
    pemasukanLainTunai: Number(summary?.pemasukanLainTunai) || 0,
    pemasukanLainNonTunai: Number(summary?.pemasukanLainNonTunai) || 0,
    pengeluaranTunai: Number(summary?.pengeluaranTunai) || 0,
    pengeluaranNonTunai: Number(summary?.pengeluaranNonTunai) || 0,
    mutasiKeTunai: Number(summary?.mutasiKeTunai) || 0,
    mutasiKeNonTunai: Number(summary?.mutasiKeNonTunai) || 0,
    pendingPengeluaranTotal: pendingTotal,
    saldoTerverifikasi: Number.isFinite(saldoTerverifikasi) ? saldoTerverifikasi : saldoTotal + pendingTotal,
    saldoTunai,
    saldoNonTunai,
    saldoTotal,
    proporsiTunaiPct,
    proporsiNonTunaiPct
  };
}

/**
 * Generator pesan pengingat WhatsApp sopan khusus siswa SMA/SMK.
 */
export function buildWhatsAppReminderUrl(student, config) {
  const digits = String(student?.noWa || '').replace(/\D/g, '');
  if (!digits) return '';

  let intl = digits;
  if (intl.startsWith('0')) intl = '62' + intl.slice(1);
  else if (intl.startsWith('8')) intl = '62' + intl;

  const nama = student.namaLengkap || 'Rekan';
  const kelas = config?.nama_kelas || 'Kelas';
  const mingguAktif = Number(config?.minggu_aktif) || 0;
  const tunggakanMinggu = Number(student.tunggakanMinggu) || 0;
  const tunggakanNominal = formatRupiah(student.tunggakanNominal || 0);
  const bendahara = config?.bendahara || 'Bendahara Kelas';

  const lines = [
    `Halo ${nama},`,
    ``,
    `Menginformasikan catatan kas kelas ${kelas} s.d. minggu ke-${mingguAktif}, masih terdapat kekurangan/tunggakan iuran sebanyak ${tunggakanMinggu} minggu sebesar ${tunggakanNominal}.`,
    ``,
    `Pembayaran bisa melalui tunai langsung di kelas atau Transfer/QRIS ke bendahara. Jika sudah bayar namun belum tercatat, silakan konfirmasi ya.`,
    ``,
    `Terima kasih.`,
    `${bendahara} — Bendahara ${kelas}`
  ];

  return `https://wa.me/${intl}?text=${encodeURIComponent(lines.join('\n'))}`;
}

/**
 * Tanda terima pembayaran iuran via WhatsApp (dikirim Bendahara setelah menerima setoran).
 */
export function buildWhatsAppReceiptUrl(student, trx, config) {
  const digits = String(student?.noWa || '').replace(/\D/g, '');
  if (!digits) return '';

  let intl = digits;
  if (intl.startsWith('0')) intl = '62' + intl.slice(1);
  else if (intl.startsWith('8')) intl = '62' + intl;

  const nama = student.namaLengkap || 'Rekan';
  const kelas = config?.nama_kelas || 'Kelas';
  const bendahara = config?.bendahara || 'Bendahara Kelas';
  const sisa = Math.max(0, Number(trx?.sisaTunggakan) || 0);

  const lines = [
    `Halo ${nama},`,
    ``,
    `Pembayaran kas kelas ${kelas} sebesar ${formatRupiah(trx?.nominal || 0)} (${trx?.metode || 'Tunai'}) pada ${formatTanggalIndo(trx?.tanggal || todayIsoDate(), false)} sudah kami terima dan dicatat.`,
    trx?.ringkasan ? `${trx.ringkasan}` : '',
    sisa > 0
      ? `Sisa kewajiban kas kelas saat ini: ${formatRupiah(sisa)}.`
      : `Status kas kelas Anda saat ini: LUNAS.`,
    ``,
    `Terima kasih.`,
    `${bendahara} — Bendahara ${kelas}`
  ].filter((l, i, arr) => !(l === '' && arr[i - 1] === ''));

  return `https://wa.me/${intl}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function extractDriveFileId(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  const pathMatch = s.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
  if (pathMatch) return pathMatch[1];
  const queryMatch = s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryMatch) return queryMatch[1];
  return '';
}

export function getDrivePreviewUrl(url) {
  const fileId = extractDriveFileId(url);
  if (fileId) {
    return `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`;
  }
  return String(url || '').trim();
}
