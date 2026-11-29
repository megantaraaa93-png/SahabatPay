/**
 * Penyimpanan percakapan Audio Assistant SahabatPay.
 *
 * Modul ini menyimpan riwayat percakapan (perintah pengguna + respons asisten)
 * di memori, bukan di LocalStorage, karena percakapan dapat memuat informasi
 * finansial sensitif.
 *
 * Dipakai bersama oleh:
 * - Input suara (transkrip Speech Recognition).
 * - Input teks (textbox Audio Mode).
 *
 * Keduanya melewati pipeline perintah yang sama di useVoiceCommand, sehingga
 * percakapan yang tampil identik dengan apa yang dibacakan TTS.
 */

const MAX_MESSAGES = 60;

// Perintah yang menyebut PIN/kata sandi tidak boleh disimpan apa adanya,
// meskipun hanya ditampilkan di layar.
const SENSITIVE_PATTERN = /\b(pin|password|kata\s+sandi|sandi)\b/i;

let messages = [];
let listeners = new Set();
let messageCounter = 0;

function maskSensitive(text) {
  if (!SENSITIVE_PATTERN.test(text)) return text;
  // Hanya deretan angka yang berpotensi PIN (4 digit atau lebih) yang disamarkan,
  // agar angka lain seperti sisa percobaan tetap terbaca.
  return text.replace(/\d{4,}/g, (digits) => '•'.repeat(digits.length));
}

function emitChange() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.warn('Assistant conversation listener error:', error);
    }
  });
}

/**
 * Menambahkan satu pesan ke riwayat percakapan.
 *
 * Pesan asisten yang identik dan berurutan tidak diduplikasi agar TTS atau
 * pengumuman berulang tidak membanjiri riwayat.
 *
 * @param {'user'|'assistant'} role
 * @param {string} text
 * @returns {Object|null} pesan yang ditambahkan, atau null jika diabaikan
 */
export function addMessage(role, text) {
  const rawText = String(text || '').trim();
  if (!rawText) return null;
  if (role !== 'user' && role !== 'assistant') return null;

  const cleanText = maskSensitive(rawText);

  const last = messages[messages.length - 1];
  if (last && last.role === role && last.text === cleanText) {
    return null;
  }

  messageCounter += 1;
  const message = {
    id: `msg-${messageCounter}`,
    role,
    text: cleanText,
    at: Date.now(),
  };

  messages = [...messages, message].slice(-MAX_MESSAGES);
  emitChange();

  return message;
}

/**
 * Snapshot pesan. Referensi array stabil sampai ada perubahan, sehingga aman
 * digunakan bersama useSyncExternalStore.
 * @returns {Array<Object>}
 */
export function getMessages() {
  return messages;
}

/**
 * Berlangganan perubahan percakapan.
 * @param {Function} listener
 * @returns {Function} fungsi berhenti berlangganan
 */
export function subscribe(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Mengosongkan riwayat percakapan (misalnya saat keluar dari Audio Mode).
 */
export function clearMessages() {
  if (messages.length === 0) return;
  messages = [];
  emitChange();
}
