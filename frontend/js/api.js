/**
 * ============================================================================
 * E-KAS KELAS — API CLIENT & DEMO SANDBOX ADAPTER (PRIVAT / LOGIN-ONLY)
 * ============================================================================
 */

import { APP_CONFIG, STORAGE_KEYS, getApiUrl, isDemoMode } from './config.js';
import { ApiError } from './api-error.js';
import { handleDemoRequest } from './demo-engine.js';

export { ApiError };

let sessionToken = '';

export function setSessionToken(token) {
  sessionToken = String(token || '');
}

/* ============================================================================
 * ANTREAN OFFLINE (hanya setoran iuran; disinkronkan otomatis saat online)
 * ============================================================================ */

const OFFLINE_QUEUEABLE = new Set(['createIuran', 'batchCreateIuran']);

function readOfflineQueue() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.OFFLINE_QUEUE);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function writeOfflineQueue(list) {
  try {
    localStorage.setItem(STORAGE_KEYS.OFFLINE_QUEUE, JSON.stringify(list));
  } catch (err) {
    // Abaikan jika storage penuh
  }
}

export function getOfflineQueueSize() {
  return readOfflineQueue().length;
}

function isLikelyOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/* ============================================================================
 * HTTP FETCH KE GOOGLE APPS SCRIPT
 * ============================================================================ */

async function requestGet(action, params = {}, customBaseUrl = null) {
  const baseUrl = customBaseUrl !== null ? customBaseUrl : getApiUrl();
  if (!baseUrl) {
    return handleDemoRequest(action, '', params);
  }

  const url = new URL(baseUrl);
  url.searchParams.set('action', action);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APP_CONFIG.REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url.toString(), { method: 'GET', signal: controller.signal });
    if (!res.ok) throw new ApiError(`HTTP ${res.status} dari Google Apps Script.`, 'HTTP_ERROR');
    const json = await res.json();
    if (!json.ok) throw new ApiError(json.error || 'Permintaan gagal.', json.code);
    return json.data;
  } catch (err) {
    if (err.name === 'AbortError') throw new ApiError('Waktu koneksi habis.', 'TIMEOUT');
    if (err instanceof ApiError) throw err;
    throw new ApiError('Gagal terhubung ke Google Apps Script.', 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }
}

async function requestPost(action, pin = '', payload = {}) {
  const baseUrl = getApiUrl();
  if (!baseUrl) {
    return handleDemoRequest(action, pin, payload);
  }

  if (OFFLINE_QUEUEABLE.has(action) && isLikelyOffline()) {
    const queue = readOfflineQueue();
    queue.push({ action, payload, queuedAt: new Date().toISOString() });
    writeOfflineQueue(queue);
    return { offlineQueued: true, queueSize: queue.length };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APP_CONFIG.REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, pin, token: sessionToken, payload }),
      signal: controller.signal
    });
    if (!res.ok) throw new ApiError(`HTTP ${res.status} dari Google Apps Script.`, 'HTTP_ERROR');
    const json = await res.json();
    if (!json.ok) throw new ApiError(json.error || 'Operasi ditolak oleh server.', json.code);
    return json.data;
  } catch (err) {
    if (err.name === 'AbortError') throw new ApiError('Waktu koneksi ke server habis.', 'TIMEOUT');
    if (err instanceof ApiError) throw err;
    if (OFFLINE_QUEUEABLE.has(action) && isLikelyOffline()) {
      const queue = readOfflineQueue();
      queue.push({ action, payload, queuedAt: new Date().toISOString() });
      writeOfflineQueue(queue);
      return { offlineQueued: true, queueSize: queue.length };
    }
    throw new ApiError('Gagal mengirim data ke Google Apps Script.', 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }
}

/** Mengirim ulang antrean offline secara berurutan. Berhenti jika koneksi masih gagal. */
export async function flushOfflineQueue(pin) {
  const queue = readOfflineQueue();
  if (queue.length === 0 || !getApiUrl()) return { synced: 0, remaining: queue.length, failed: [] };

  let synced = 0;
  const failed = [];
  const remaining = [];

  for (let i = 0; i < queue.length; i += 1) {
    const job = queue[i];
    try {
      await requestPost(job.action, pin, job.payload);
      synced += 1;
    } catch (err) {
      if (err.code === 'NETWORK_ERROR' || err.code === 'TIMEOUT') {
        remaining.push(...queue.slice(i));
        break;
      }
      failed.push({ job, error: err.message });
    }
  }

  writeOfflineQueue(remaining);
  return { synced, remaining: remaining.length, failed };
}

/* ============================================================================
 * KOMPRESI FOTO NOTA DI BROWSER
 * ============================================================================ */

export function compressReceiptFile(
  file,
  maxWidth = APP_CONFIG.IMAGE_MAX_WIDTH,
  quality = APP_CONFIG.IMAGE_QUALITY
) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('File nota tidak dipilih.'));
      return;
    }

    if (file.type === 'application/pdf') {
      if (file.size > 3 * 1024 * 1024) {
        reject(new Error('File PDF maksimal 3 MB.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        resolve({
          base64: reader.result,
          mimeType: 'application/pdf',
          fileName: file.name,
          originalSize: file.size,
          compressedSize: file.size
        });
      };
      reader.onerror = () => reject(new Error('Gagal membaca file PDF.'));
      reader.readAsDataURL(file);
      return;
    }

    if (!file.type.startsWith('image/')) {
      reject(new Error('Format nota harus gambar (JPG/PNG/WebP) atau PDF.'));
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({
          base64: dataUrl,
          mimeType: 'image/jpeg',
          fileName: file.name.replace(/\.[^.]+$/, '') + '.jpg',
          originalSize: file.size,
          compressedSize: Math.round((dataUrl.length * 3) / 4)
        });
      };
      img.onerror = () => reject(new Error('Gagal memproses gambar nota.'));
      img.src = ev.target.result;
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

export const api = {
  isDemoMode,
  ping: (customUrl = null) => requestGet('ping', {}, customUrl),
  login: async (pin, expectedRole = '', context = {}) => {
    setSessionToken('');
    const res = await requestPost('login', pin, {
      expectedRole,
      expectedSubRole: context.expectedSubRole || '',
      namaSekolah: context.namaSekolah || '',
      semester: context.semester || '',
      tahunAjaran: context.tahunAjaran || ''
    });
    if (expectedRole && res.role && res.role !== expectedRole) {
      throw new ApiError(
        `Password tersebut terdaftar untuk akun ${res.role}, bukan ${expectedRole}. Silakan pilih akun yang sesuai.`,
        'ROLE_MISMATCH'
      );
    }
    setSessionToken(res.sessionToken || '');
    return res;
  },
  requestPasswordReset: (payload = {}) => requestPost('requestPasswordReset', '', payload),
  confirmPasswordReset: (payload = {}) => requestPost('confirmPasswordReset', '', payload),
  logout: async () => {
    const token = sessionToken;
    setSessionToken('');
    if (!token || !getApiUrl()) return { loggedOut: true };
    try {
      return await requestPost('logout', '', { token });
    } catch (err) {
      return { loggedOut: true };
    }
  },
  getAdminData: (pin) => requestPost('getAdminData', pin, {}),
  createSiswa: (pin, payload) => requestPost('createSiswa', pin, payload),
  updateSiswa: (pin, payload) => requestPost('updateSiswa', pin, payload),
  deleteSiswa: (pin, payload) => requestPost('deleteSiswa', pin, payload),
  restoreSiswa: (pin, payload) => requestPost('restoreSiswa', pin, payload),
  bulkImportSiswa: (pin, payload) => requestPost('bulkImportSiswa', pin, payload),
  createIuran: (pin, payload) => requestPost('createIuran', pin, payload),
  batchCreateIuran: (pin, payload) => requestPost('batchCreateIuran', pin, payload),
  updateIuran: (pin, payload) => requestPost('updateIuran', pin, payload),
  deleteIuran: (pin, payload) => requestPost('deleteIuran', pin, payload),
  createKas: (pin, payload) => requestPost('createKas', pin, payload),
  updateKas: (pin, payload) => requestPost('updateKas', pin, payload),
  deleteKas: (pin, payload) => requestPost('deleteKas', pin, payload),
  auditKas: (pin, payload) => requestPost('auditKas', pin, payload),
  reopenKas: (pin, payload) => requestPost('reopenKas', pin, payload),
  incrementMingguAktif: (pin, payload = {}) => requestPost('incrementMingguAktif', pin, payload),
  updateConfig: (pin, payload) => requestPost('updateConfig', pin, payload),
  updateSecurityPins: (pin, payload) => requestPost('updateSecurityPins', pin, payload),
  saveCashOpname: (pin, payload) => requestPost('saveCashOpname', pin, payload),
  savePatunganProgram: (pin, payload) => requestPost('savePatunganProgram', pin, payload),
  closeSemesterBook: (pin, payload) => requestPost('closeSemesterBook', pin, payload),
  flushOfflineQueue,
  getOfflineQueueSize
};
