/**
 * ============================================================================
 * E-KAS KELAS — MODUL TAB TAMBAHAN & MODAL KONTEKSTUAL
 * ============================================================================
 * Memisahkan logika tampilan:
 * - Tab 2B: Centang Kas Mingguan (Checklist matriks per minggu sekelas)
 * - Tab 2C: Patungan Kelas & Program Khusus (Terpisah dari kas rutin)
 * - Modal Edit Transaksi Iuran & Arsip Pemulihan Siswa Terhapus
 * ============================================================================
 */

import { DEFAULT_CONFIG_FALLBACK } from './config.js';
import {
  buildStudentWeekGrid,
  computeCheckNominal,
  escapeHtml,
  formatCompactRupiah,
  formatRupiah,
  todayIsoDate
} from './calculator.js';
import { api } from './api.js';

export function createExtraTabs({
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
}) {
  function getCentangPendingSummary(students, cfg) {
    const sel = state.centang.selection || {};
    const list = [];
    let totalNominal = 0;

    (students || []).forEach((s) => {
      const targetWeek = Number(sel[s.studentId]) || 0;
      if (!targetWeek) return;
      const nominal = computeCheckNominal(s, targetWeek, cfg);
      if (nominal <= 0) return;
      totalNominal += nominal;
      list.push({
        student: s,
        targetWeek,
        nominal,
        keterangan: `Centang kas s.d. Minggu ke-${targetWeek}`
      });
    });

    return { list, totalNominal };
  }

  function renderAdminCentangTab(root, data) {
    const cfg = data.config || DEFAULT_CONFIG_FALLBACK;
    const summary = data.summary || {};
    const isBendahara = state.auth.role === 'Bendahara';
    const activeWeek = Math.max(1, Number(summary.mingguAktif) || 1);
    const weekNums = Array.from({ length: activeWeek }, (_, i) => i + 1);
    const allStudents = data.students || [];

    const q = String(state.centang.search || '').toLowerCase();
    const visibleStudents = q
      ? allStudents.filter((s) =>
          `${s.namaLengkap} ${s.nisn} ${s.studentId}`.toLowerCase().includes(q)
        )
      : allStudents;

    const { list: pendingList, totalNominal: pendingTotal } = getCentangPendingSummary(
      allStudents,
      cfg
    );

    const weekHeadersHtml = weekNums
      .map(
        (w) => `
        <th>
          <button
            type="button"
            class="week-head-btn"
            data-week-col="${w}"
            title="${
              isBendahara
                ? `Klik untuk mencentang sekaligus semua siswa yang belum bayar s.d. Minggu ${w}`
                : `Minggu ke-${w}`
            }"
            ${!isBendahara ? 'disabled' : ''}
          >
            M${w}
          </button>
        </th>
      `
      )
      .join('');

    const rowsHtml =
      visibleStudents.length === 0
        ? `<tr><td colspan="${weekNums.length + 2}" class="text-center text-sm text-slate-400 py-10">Tidak ada siswa yang sesuai pencarian.</td></tr>`
        : visibleStudents
            .map((s) => {
              const grid = buildStudentWeekGrid(s, cfg);
              const selectedTarget = Number(state.centang.selection[s.studentId]) || 0;
              const rowNominal = selectedTarget
                ? computeCheckNominal(s, selectedTarget, cfg)
                : 0;

              const weekCells = weekNums
                .map((w) => {
                  if (grid.isExempt || w < grid.mingguMulai) {
                    return `<td><span class="week-cell is-na" title="${grid.isExempt ? escapeHtml(s.status) : `Mulai Mg ke-${grid.mingguMulai}`}">-</span></td>`;
                  }
                  const cell = grid.weeks.find((x) => x.week === w);
                  if (cell && cell.paid) {
                    return `<td><button type="button" class="week-cell is-paid" disabled title="Minggu ${w} sudah lunas"><i data-lucide="check" class="w-3.5 h-3.5"></i></button></td>`;
                  }
                  const isSelected = selectedTarget >= w;
                  return `
                    <td>
                      <button
                        type="button"
                        class="week-cell ${isSelected ? 'is-pending' : ''}"
                        data-sid="${escapeHtml(s.studentId)}"
                        data-week="${w}"
                        ${!isBendahara ? 'disabled' : ''}
                        title="Minggu ke-${w} (${escapeHtml(formatRupiah(cell ? cell.tarif : cfg.tarif_mingguan))})"
                      >
                        <i data-lucide="check" class="w-3.5 h-3.5"></i>
                      </button>
                    </td>
                  `;
                })
                .join('');

              return `
                <tr>
                  <td class="sticky-name">
                    <div class="font-semibold text-xs text-slate-900 truncate max-w-[190px]">${escapeHtml(s.namaLengkap)}</div>
                    <div class="font-mono-num text-[10px] text-slate-500">
                      ${grid.isExempt ? escapeHtml(s.status) : `${s.mingguTerbayar}/${s.mingguWajib} mg`}
                      ${s.tunggakanNominal > 0 && !grid.isExempt ? ` • -${escapeHtml(formatCompactRupiah(s.tunggakanNominal))}` : ''}
                    </div>
                  </td>
                  ${weekCells}
                  <td class="font-mono-num text-xs font-semibold text-right pr-4 ${rowNominal > 0 ? 'text-[#0D6E5C]' : 'text-slate-300'}">
                    ${rowNominal > 0 ? `+${escapeHtml(formatRupiah(rowNominal))}` : '-'}
                  </td>
                </tr>
              `;
            })
            .join('');

    root.innerHTML = `
      <div class="space-y-4">
        <div class="surface-card overflow-hidden">
          <div class="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 class="text-base font-bold text-slate-900">Centang Kas Mingguan Sekelas</h2>
              <p class="text-xs text-slate-500 mt-0.5">
                ${
                  isBendahara
                    ? `Klik kotak minggu pada siswa atau klik judul kolom (M1..M${activeWeek}) untuk mencentang pelunasan satu kelas sekaligus.`
                    : 'Mode pantau Wali Kelas: kotak hijau menandakan minggu sudah terbayar oleh siswa.'
                }
              </p>
            </div>
            ${
              isBendahara
                ? `
              <div class="flex flex-wrap items-center gap-2">
                <div class="segmented-control" id="centang-metode-toggle">
                  <button type="button" data-metode="Tunai" class="segmented-btn ${state.centang.metode === 'Tunai' ? 'active' : ''}">Tunai</button>
                  <button type="button" data-metode="Transfer-QRIS" class="segmented-btn ${state.centang.metode === 'Transfer-QRIS' ? 'active' : ''}">Transfer-QRIS</button>
                </div>
                <input id="centang-tanggal-input" type="date" value="${escapeHtml(state.centang.tanggal)}" class="input-field !w-auto !py-1.5 font-mono-num text-xs" />
              </div>
            `
                : ''
            }
          </div>

          <div class="p-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div class="relative flex-1 min-w-[200px] max-w-sm">
              <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"></i>
              <input
                id="centang-search-input"
                type="text"
                value="${escapeHtml(state.centang.search)}"
                placeholder="Cari nama atau NISN siswa..."
                class="input-field !pl-9 !py-1.5 text-xs"
              />
            </div>
            <div class="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
              <span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded bg-[#0D6E5C] inline-block"></span>Sudah Lunas</span>
              <span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded bg-[#0F172A] inline-block"></span>Dipilih Simpan</span>
              <span class="inline-flex items-center gap-1.5"><span class="w-3 h-3 rounded border border-slate-300 bg-white inline-block"></span>Belum Bayar</span>
            </div>
          </div>

          <div class="check-grid-wrap">
            <table class="check-grid">
              <thead>
                <tr>
                  <th class="sticky-name">Siswa</th>
                  ${weekHeadersHtml}
                  <th class="text-right pr-4">Setoran Baru</th>
                </tr>
              </thead>
              <tbody id="centang-grid-tbody">
                ${rowsHtml}
              </tbody>
            </table>
          </div>

          ${
            isBendahara
              ? `
            <div class="check-sticky-bar px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div class="text-xs text-slate-700">
                <strong class="font-mono-num text-slate-900">${pendingList.length}</strong> siswa dicentang •
                Total setoran: <strong class="font-mono-num text-sm text-[#0D6E5C]">${escapeHtml(formatRupiah(pendingTotal))}</strong>
                <span class="text-slate-400">(${escapeHtml(state.centang.metode)})</span>
              </div>
              <div class="flex items-center gap-2">
                <button id="btn-centang-reset" type="button" class="btn-secondary !py-1.5 !px-3 !text-xs" ${pendingList.length === 0 ? 'disabled' : ''}>
                  Reset Centang
                </button>
                <button id="btn-centang-save" type="button" class="btn-emerald !py-2 !px-4 !text-xs" ${pendingList.length === 0 ? 'disabled' : ''}>
                  <i data-lucide="check-check" class="w-4 h-4"></i>
                  <span>Simpan Semua Centang (${pendingList.length})</span>
                </button>
              </div>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;

    $('centang-search-input')?.addEventListener('input', (e) => {
      state.centang.search = String(e.target.value || '').trim();
      const pos = e.target.selectionStart;
      renderAdminCentangTab(root, data);
      refreshIcons();
      const inp = $('centang-search-input');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(pos, pos);
      }
    });

    $('centang-metode-toggle')?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-metode]');
      if (!btn) return;
      state.centang.metode = btn.dataset.metode;
      renderAdminCentangTab(root, data);
      refreshIcons();
    });

    $('centang-tanggal-input')?.addEventListener('change', (e) => {
      state.centang.tanggal = e.target.value || todayIsoDate();
    });

    $('centang-grid-tbody')?.addEventListener('click', (e) => {
      if (!isBendahara) return;
      const cellBtn = e.target.closest('button.week-cell[data-sid]');
      if (!cellBtn || cellBtn.disabled) return;
      const sid = cellBtn.dataset.sid;
      const w = Number(cellBtn.dataset.week);
      const student = allStudents.find((s) => s.studentId === sid);
      if (!student) return;
      const grid = buildStudentWeekGrid(student, cfg);
      const curr = Number(state.centang.selection[sid]) || 0;
      if (curr === w) {
        const prevUnpaid = w - 1 > grid.paidThrough ? w - 1 : 0;
        if (prevUnpaid > 0) state.centang.selection[sid] = prevUnpaid;
        else delete state.centang.selection[sid];
      } else {
        state.centang.selection[sid] = w;
      }
      renderAdminCentangTab(root, data);
      refreshIcons();
    });

    document.querySelectorAll('.week-head-btn[data-week-col]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!isBendahara) return;
        const w = Number(btn.dataset.weekCol);
        const unpaidVisible = visibleStudents.filter((s) => {
          const g = buildStudentWeekGrid(s, cfg);
          return !g.isExempt && w >= g.mingguMulai && g.paidThrough < w;
        });
        if (unpaidVisible.length === 0) return;

        const allSelectedToWeek = unpaidVisible.every(
          (s) => (Number(state.centang.selection[s.studentId]) || 0) >= w
        );
        unpaidVisible.forEach((s) => {
          if (allSelectedToWeek) delete state.centang.selection[s.studentId];
          else state.centang.selection[s.studentId] = w;
        });
        renderAdminCentangTab(root, data);
        refreshIcons();
      });
    });

    $('btn-centang-reset')?.addEventListener('click', () => {
      state.centang.selection = {};
      renderAdminCentangTab(root, data);
      refreshIcons();
    });

    $('btn-centang-save')?.addEventListener('click', async () => {
      if (pendingList.length === 0) return;
      const saveBtn = $('btn-centang-save');
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<span>Menyimpan...</span>';

      try {
        const payload = {
          metode: state.centang.metode,
          tanggal: state.centang.tanggal || todayIsoDate(),
          items: pendingList.map((p) => ({
            studentId: p.student.studentId,
            nominalBayar: p.nominal,
            metode: state.centang.metode,
            tanggal: state.centang.tanggal || todayIsoDate(),
            keterangan: p.keterangan
          }))
        };
        const res = await api.batchCreateIuran(state.auth.pin, payload);
        state.centang.selection = {};
        if (res && res.offlineQueued) {
          updateOfflineBadge();
          showToast(
            `${payload.items.length} centang kas disimpan offline dan akan dikirim otomatis saat online.`,
            'info'
          );
          renderAdminCentangTab(root, data);
          refreshIcons();
          return;
        }
        await applyAdminMutationResult(
          res,
          `${pendingList.length} setoran centang (${formatRupiah(pendingTotal)}) berhasil disimpan.`
        );
      } catch (err) {
        showToast(err.message || 'Gagal menyimpan centang kas.', 'error');
        saveBtn.disabled = false;
        saveBtn.innerHTML = `<i data-lucide="check-check" class="w-4 h-4"></i><span>Simpan Semua Centang (${pendingList.length})</span>`;
        refreshIcons();
      }
    });
  }

  function parsePatunganPrograms(cfg) {
    try {
      const list = JSON.parse(cfg?.program_patungan_json || '[]');
      return Array.isArray(list) ? list : [];
    } catch (err) {
      return [];
    }
  }

  function openPatunganPayModal(program, student, defaultAmt) {
    openDynamicModal(`
      <div class="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h3 class="text-base font-bold text-slate-900">Setoran Patungan • ${escapeHtml(student.namaLengkap)}</h3>
          <p class="text-xs text-slate-500 mt-0.5">${escapeHtml(program.nama)}</p>
        </div>
        <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <form id="form-pay-patungan" class="mt-4 space-y-3.5">
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Nominal Setoran (Rp)</label>
          <input name="nominal" type="number" min="500" value="${escapeHtml(String(defaultAmt))}" class="input-field font-mono-num font-semibold" required />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Metode</label>
            <select name="metode" class="input-field">
              <option value="Tunai">Kas Tunai</option>
              <option value="Transfer-QRIS">Transfer-QRIS</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Tanggal</label>
            <input name="tanggal" type="date" value="${escapeHtml(todayIsoDate())}" class="input-field font-mono-num" required />
          </div>
        </div>
        <div class="pt-2 flex justify-end gap-2">
          <button type="button" class="btn-close-dyn btn-secondary">Batal</button>
          <button id="btn-submit-patungan-pay" type="submit" class="btn-emerald">Simpan Setoran Patungan</button>
        </div>
      </form>
    `);
    document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
    $('form-pay-patungan')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = $('btn-submit-patungan-pay');
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
      try {
        const res = await api.createKas(state.auth.pin, {
          jenis: 'Pemasukan Lain',
          kategori: 'Hasil Usaha Kelas',
          tanggal: String(fd.get('tanggal')),
          metode: String(fd.get('metode')),
          nominal: Number(fd.get('nominal')),
          uraian: `[PATUNGAN:${program.id}] ${student.namaLengkap} (${student.studentId}) - ${program.nama}`
        });
        closeDynamicModal();
        await applyAdminMutationResult(res, `Setoran patungan ${student.namaLengkap} disimpan.`);
      } catch (err) {
        showToast(err.message || 'Gagal menyimpan setoran patungan.', 'error');
        btn.disabled = false;
        btn.textContent = 'Simpan Setoran Patungan';
      }
    });
  }

  function renderAdminPatunganTab(root, data) {
    const cfg = data.config || DEFAULT_CONFIG_FALLBACK;
    const isBendahara = state.auth.role === 'Bendahara';
    const programs = parsePatunganPrograms(cfg);
    const students = (data.students || []).filter((s) => s.status !== 'Pindah');
    const validKas = (data.kas || []).filter((k) => k.statusAudit !== 'Ditolak');

    if (!state.patunganProgramId || !programs.some((p) => p.id === state.patunganProgramId)) {
      state.patunganProgramId = programs[0]?.id || '';
    }
    const activeProgram = programs.find((p) => p.id === state.patunganProgramId) || null;

    const paidByStudent = {};
    let totalTerkumpul = 0;
    let totalTerpakai = 0;

    if (activeProgram) {
      const tag = `[PATUNGAN:${activeProgram.id}]`;
      validKas.forEach((k) => {
        const uraian = String(k.uraian || '');
        if (!uraian.includes(tag)) return;
        const nom = Math.max(0, Number(k.nominal) || 0);
        if (k.jenis === 'Pemasukan Lain') {
          totalTerkumpul += nom;
          const m = uraian.match(/\(SIS-\d+\)/);
          if (m) {
            const sid = m[0].slice(1, -1);
            paidByStudent[sid] = (paidByStudent[sid] || 0) + nom;
          }
        } else if (k.jenis === 'Pengeluaran') {
          totalTerpakai += nom;
        }
      });
    }

    const sisaEvent = totalTerkumpul - totalTerpakai;

    root.innerHTML = `
      <div class="space-y-5">
        <div class="surface-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 class="text-base font-bold text-slate-900">Patungan Kelas &amp; Kegiatan Khusus</h2>
            <p class="text-xs text-slate-500 mt-0.5">
              Pisahkan patungan kaos kelas, classmeeting, atau Hari Guru dari iuran mingguan agar status lunas mingguan siswa tidak bercampur.
            </p>
          </div>
          <button id="btn-new-patungan" type="button" class="btn-emerald shrink-0">
            <i data-lucide="plus" class="w-4 h-4"></i>
            <span>Buat Program Patungan</span>
          </button>
        </div>

        ${
          programs.length === 0
            ? `
          <div class="surface-card p-10 text-center space-y-2">
            <p class="text-sm font-semibold text-slate-800">Belum Ada Program Patungan Khusus</p>
            <p class="text-xs text-slate-500 max-w-md mx-auto">
              Klik "Buat Program Patungan" untuk mencatat iuran khusus seperti Pembuatan Baju Kelas, Classmeeting, atau Kado Hari Guru secara terpisah dari kas rutin.
            </p>
          </div>
        `
            : `
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div class="lg:col-span-4 space-y-3">
              ${programs
                .map(
                  (p) => `
                <div class="surface-card p-4 cursor-pointer transition-colors ${p.id === activeProgram?.id ? 'border-[#0D6E5C] ring-2 ring-[#0D6E5C]/15' : 'hover:bg-slate-50'}" data-select-patungan="${escapeHtml(p.id)}">
                  <div class="flex items-start justify-between gap-2">
                    <div>
                      <span class="status-pill ${p.status === 'Selesai' ? 'badge-netral' : 'badge-lunas'} !text-[10px]">${escapeHtml(p.status)}</span>
                      <h3 class="text-sm font-bold text-slate-900 mt-1.5">${escapeHtml(p.nama)}</h3>
                      <p class="font-mono-num text-xs font-semibold text-[#0D6E5C] mt-0.5">${escapeHtml(formatRupiah(p.targetPerSiswa))}/siswa</p>
                    </div>
                    <button type="button" class="btn-delete-patungan p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50" data-prog-id="${escapeHtml(p.id)}" title="Hapus Program">
                      <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                    </button>
                  </div>
                  ${p.keterangan ? `<p class="text-[11px] text-slate-500 mt-2">${escapeHtml(p.keterangan)}</p>` : ''}
                </div>
              `
                )
                .join('')}
            </div>

            <div class="lg:col-span-8 surface-card overflow-hidden">
              ${
                activeProgram
                  ? `
                <div class="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 class="text-base font-bold text-slate-900">${escapeHtml(activeProgram.nama)}</h3>
                    <p class="font-mono-num text-xs text-slate-500 mt-0.5">
                      Target ${escapeHtml(formatRupiah(activeProgram.targetPerSiswa))}/siswa •
                      Terkumpul <strong class="text-[#0D6E5C]">${escapeHtml(formatRupiah(totalTerkumpul))}</strong> •
                      Terpakai <strong class="text-rose-700">${escapeHtml(formatRupiah(totalTerpakai))}</strong> •
                      Sisa <strong class="text-slate-900">${escapeHtml(formatRupiah(sisaEvent))}</strong>
                    </p>
                  </div>
                  ${
                    isBendahara
                      ? `
                    <button id="btn-patungan-expense" type="button" class="btn-expense !py-1.5 !px-3 !text-xs">
                      <i data-lucide="minus-circle" class="w-3.5 h-3.5"></i>
                      <span>Catat Belanja Event</span>
                    </button>
                  `
                      : ''
                  }
                </div>

                <div class="overflow-x-auto">
                  <table class="ledger-table table-cards">
                    <thead>
                      <tr>
                        <th>Siswa</th>
                        <th class="text-right">Sudah Bayar</th>
                        <th>Status</th>
                        ${isBendahara ? '<th class="text-right">Aksi</th>' : ''}
                      </tr>
                    </thead>
                    <tbody>
                      ${students
                        .map((s) => {
                          const paid = paidByStudent[s.studentId] || 0;
                          const isDone = paid >= activeProgram.targetPerSiswa;
                          const remain = Math.max(0, activeProgram.targetPerSiswa - paid);
                          return `
                            <tr>
                              <td data-label="Siswa">
                                <div class="font-semibold text-slate-900">${escapeHtml(s.namaLengkap)}</div>
                                <div class="font-mono-num text-[11px] text-slate-500">${escapeHtml(s.studentId)}</div>
                              </td>
                              <td data-label="Sudah Bayar" class="font-mono-num text-right font-semibold ${paid > 0 ? 'text-[#0D6E5C]' : 'text-slate-400'}">
                                ${escapeHtml(formatRupiah(paid))}
                              </td>
                              <td data-label="Status">
                                <span class="status-pill ${isDone ? 'badge-lunas' : paid > 0 ? 'badge-kurang' : 'badge-netral'}">
                                  ${isDone ? 'Lunas Event' : paid > 0 ? `Kurang ${formatRupiah(remain)}` : 'Belum Bayar'}
                                </span>
                              </td>
                              ${
                                isBendahara
                                  ? `
                                <td data-label="" class="text-right">
                                  <button
                                    type="button"
                                    class="btn-pay-patungan btn-secondary !py-1 !px-2.5 !text-xs"
                                    data-sid="${escapeHtml(s.studentId)}"
                                    data-remain="${remain > 0 ? remain : activeProgram.targetPerSiswa}"
                                  >
                                    <i data-lucide="plus" class="w-3.5 h-3.5"></i>
                                    <span>Catat Bayar</span>
                                  </button>
                                </td>
                              `
                                  : ''
                              }
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>
              `
                  : ''
              }
            </div>
          </div>
        `
        }
      </div>
    `;

    $('btn-new-patungan')?.addEventListener('click', () => {
      openDynamicModal(`
        <div class="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
          <div>
            <h3 class="text-base font-bold text-slate-900">Buat Program Patungan Khusus</h3>
            <p class="text-xs text-slate-500 mt-0.5">Dicatat terpisah dari iuran kas mingguan.</p>
          </div>
          <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
        </div>
        <form id="form-new-patungan" class="mt-4 space-y-3.5">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Nama Program / Kegiatan</label>
            <input name="nama" type="text" placeholder="Contoh: Pembuatan Kaos Kelas / Kado Hari Guru" class="input-field" required />
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Nominal Iuran per Siswa (Rp)</label>
            <input name="targetPerSiswa" type="number" min="500" placeholder="Contoh: 50000" class="input-field font-mono-num" required />
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Keterangan (Opsional)</label>
            <input name="keterangan" type="text" placeholder="Batas waktu atau rincian kegiatan" class="input-field" />
          </div>
          <div class="pt-2 flex justify-end gap-2">
            <button type="button" class="btn-close-dyn btn-secondary">Batal</button>
            <button id="btn-submit-patungan" type="submit" class="btn-emerald">Simpan Program</button>
          </div>
        </form>
      `);
      document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
      $('form-new-patungan')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const btn = $('btn-submit-patungan');
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
        try {
          const res = await api.savePatunganProgram(state.auth.pin, {
            mode: 'create',
            nama: String(fd.get('nama') || '').trim(),
            targetPerSiswa: Number(fd.get('targetPerSiswa')),
            keterangan: String(fd.get('keterangan') || '').trim()
          });
          closeDynamicModal();
          await applyAdminMutationResult(res, 'Program patungan khusus berhasil dibuat.');
        } catch (err) {
          showToast(err.message || 'Gagal membuat program patungan.', 'error');
          btn.disabled = false;
          btn.textContent = 'Simpan Program';
        }
      });
    });

    document.querySelectorAll('[data-select-patungan]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.btn-delete-patungan')) return;
        state.patunganProgramId = card.dataset.selectPatungan;
        renderAdminPatunganTab(root, data);
        refreshIcons();
      });
    });

    document.querySelectorAll('.btn-delete-patungan').forEach((btn) => {
      btn.addEventListener('click', () => {
        openReasonConfirmModal({
          title: 'Hapus Program Patungan',
          message: 'Program patungan akan dihapus dari daftar (transaksi yang sudah tercatat di Buku Kas Umum tetap tersimpan aman).',
          confirmLabel: 'Hapus Program',
          onConfirm: async (alasan) => {
            const res = await api.savePatunganProgram(state.auth.pin, {
              mode: 'delete',
              id: btn.dataset.progId,
              alasan
            });
            await applyAdminMutationResult(res, 'Program patungan dihapus.');
          }
        });
      });
    });

    document.querySelectorAll('.btn-pay-patungan').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!activeProgram) return;
        const s = students.find((x) => x.studentId === btn.dataset.sid);
        if (!s) return;
        openPatunganPayModal(activeProgram, s, Number(btn.dataset.remain) || activeProgram.targetPerSiswa);
      });
    });

    $('btn-patungan-expense')?.addEventListener('click', () => {
      if (!activeProgram) return;
      openKasFormModal('Pengeluaran', null, {
        prefillUraian: `[PATUNGAN:${activeProgram.id}] Belanja ${activeProgram.nama}`
      });
    });
  }

  function openEditIuranModal(tx, student) {
    openDynamicModal(`
      <div class="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h3 class="text-base font-bold text-slate-900">Edit Transaksi Iuran ${escapeHtml(tx.trxId)}</h3>
          <p class="text-xs text-slate-500 mt-0.5">${escapeHtml(student.namaLengkap)} (${escapeHtml(student.studentId)})</p>
        </div>
        <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <form id="form-edit-trx" class="mt-4 space-y-3.5">
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Nominal (Rp)</label>
            <input name="nominalBayar" type="number" min="1" value="${escapeHtml(String(tx.nominalBayar))}" class="input-field font-mono-num font-semibold" required />
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">Tanggal</label>
            <input name="tanggal" type="date" value="${escapeHtml(tx.tanggal)}" class="input-field font-mono-num" required />
          </div>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Metode Pembayaran</label>
          <select name="metode" class="input-field">
            <option value="Tunai" ${tx.metode === 'Tunai' ? 'selected' : ''}>Tunai</option>
            <option value="Transfer-QRIS" ${tx.metode === 'Transfer-QRIS' ? 'selected' : ''}>Transfer-QRIS</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Keterangan</label>
          <input name="keterangan" type="text" value="${escapeHtml(tx.keterangan || '')}" class="input-field" />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-700 mb-1">Alasan Koreksi (Wajib untuk Audit Log)</label>
          <input name="alasan" type="text" placeholder="Contoh: Salah pilih metode Tunai seharusnya QRIS" class="input-field" required />
        </div>
        <div class="pt-2 flex justify-end gap-2">
          <button type="button" class="btn-close-dyn btn-secondary">Batal</button>
          <button id="btn-submit-edit-trx" type="submit" class="btn-emerald">Simpan Perubahan</button>
        </div>
      </form>
    `);
    document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
    $('form-edit-trx')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = $('btn-submit-edit-trx');
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
      try {
        const res = await api.updateIuran(state.auth.pin, {
          trxId: tx.trxId,
          nominalBayar: Number(fd.get('nominalBayar')),
          tanggal: String(fd.get('tanggal')),
          metode: String(fd.get('metode')),
          keterangan: String(fd.get('keterangan') || '').trim(),
          alasan: String(fd.get('alasan') || '').trim()
        });
        closeDynamicModal();
        await applyAdminMutationResult(res, `Transaksi ${tx.trxId} berhasil diperbarui.`);
      } catch (err) {
        showToast(err.message || 'Gagal memperbarui transaksi iuran.', 'error');
        btn.disabled = false;
        btn.textContent = 'Simpan Perubahan';
      }
    });
  }

  function openDeletedStudentsModal(deletedStudents) {
    openDynamicModal(`
      <div class="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h3 class="text-base font-bold text-slate-900">Arsip Siswa Terhapus (${deletedStudents.length})</h3>
          <p class="text-xs text-slate-500 mt-0.5">Pulihkan siswa agar riwayat pembayaran iuran lamanya tetap terhubung.</p>
        </div>
        <button type="button" class="btn-close-dyn p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div class="mt-4 divide-y divide-slate-100 max-h-80 overflow-y-auto">
        ${deletedStudents
          .map(
            (s) => `
            <div class="py-2.5 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <p class="text-xs font-semibold text-slate-900 truncate">${escapeHtml(s.namaLengkap)}</p>
                <p class="font-mono-num text-[11px] text-slate-500">${escapeHtml(s.studentId)} • NISN ${escapeHtml(s.nisn || '-')}</p>
              </div>
              <button type="button" class="btn-restore-one btn-emerald !py-1 !px-2.5 !text-xs shrink-0" data-sid="${escapeHtml(s.studentId)}">
                Pulihkan
              </button>
            </div>
          `
          )
          .join('')}
      </div>
    `);
    document.querySelectorAll('.btn-close-dyn').forEach((b) => b.addEventListener('click', closeDynamicModal));
    document.querySelectorAll('.btn-restore-one').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'Memulihkan...';
        try {
          const res = await api.restoreSiswa(state.auth.pin, {
            studentId: btn.dataset.sid,
            alasan: 'Pemulihan siswa dari arsip terhapus'
          });
          closeDynamicModal();
          await applyAdminMutationResult(res, `Siswa ${btn.dataset.sid} berhasil dipulihkan.`);
        } catch (err) {
          showToast(err.message || 'Gagal memulihkan siswa.', 'error');
          btn.disabled = false;
          btn.textContent = 'Pulihkan';
        }
      });
    });
  }

  return {
    renderAdminCentangTab,
    renderAdminPatunganTab,
    openEditIuranModal,
    openDeletedStudentsModal
  };
}
