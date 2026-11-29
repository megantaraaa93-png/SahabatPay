/**
 * Helper normalisasi hasil verifikasi PIN.
 *
 * AuthContext.verifyTransactionPin mengembalikan objek
 * `{ success: boolean, message?: string }`, bukan boolean. Memakai nilai objek
 * langsung di dalam `if (!result)` selalu bernilai false karena objek selalu
 * truthy, sehingga PIN salah dapat lolos. Helper ini menjadi satu-satunya
 * cara membaca hasil verifikasi PIN.
 *
 * @param {{success?: boolean}|boolean|null|undefined} result
 * @returns {boolean}
 */
export function isPinVerified(result) {
  if (result === true) return true;
  if (result && typeof result === 'object') return result.success === true;
  return false;
}

/**
 * Mengambil pesan kesalahan verifikasi PIN (jika ada).
 * @param {{message?: string}|null|undefined} result
 * @param {string} fallback
 * @returns {string}
 */
export function getPinErrorMessage(result, fallback = 'PIN transaksi yang Anda masukkan tidak cocok.') {
  if (result && typeof result === 'object' && typeof result.message === 'string' && result.message.trim()) {
    return result.message;
  }
  return fallback;
}
