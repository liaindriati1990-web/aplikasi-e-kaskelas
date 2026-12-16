/**
 * Kelas error terstandar untuk seluruh lapisan API E-KasKelas.
 */
export class ApiError extends Error {
  constructor(message, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}
