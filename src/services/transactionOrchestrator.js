/**
 * Orkestrasi keputusan transaksi Audio Assistant SahabatPay.
 *
 * Modul ini MURNI (tanpa React, tanpa efek samping). Ia hanya memutuskan
 * langkah berikutnya berdasarkan tahap transaksi saat ini dan hasil parsing
 * perintah. VoiceTransactionContext mengeksekusi keputusan tersebut.
 *
 * Pemisahan ini penting untuk keamanan: alur konfirmasi dan gerbang PIN dapat
 * diuji langsung tanpa merender React, sehingga regresi seperti "PIN salah
 * tetap lolos" tidak bisa lolos deteksi lagi.
 *
 * Dipakai bersama oleh input suara dan input teks karena keduanya memanggil
 * fungsi yang sama di context.
 */

export const TRANSACTION_STEPS = {
  IDLE: 'IDLE',
  // Transfer
  SELECTING_RECIPIENT: 'SELECTING_RECIPIENT',
  // QRIS
  SELECTING_MERCHANT: 'SELECTING_MERCHANT',
  ENTERING_AMOUNT: 'ENTERING_AMOUNT',
  REVIEWING: 'REVIEWING',
  AWAITING_CONFIRMATION: 'AWAITING_CONFIRMATION',
  AWAITING_PIN: 'AWAITING_PIN',
  PROCESSING: 'PROCESSING',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  // Top Up
  SELECTING_METHOD: 'SELECTING_METHOD',
};

export const TRANSACTION_ACTIONS = {
  UNHANDLED: 'UNHANDLED',
  CANCEL: 'CANCEL',
  START: 'START',
  RESTART: 'RESTART',
  SET_RECIPIENT: 'SET_RECIPIENT',
  SET_MERCHANT: 'SET_MERCHANT',
  SET_AMOUNT: 'SET_AMOUNT',
  REQUEST_PIN: 'REQUEST_PIN',
  CHANGE_AMOUNT: 'CHANGE_AMOUNT',
  CHANGE_RECIPIENT: 'CHANGE_RECIPIENT',
  CHANGE_MERCHANT: 'CHANGE_MERCHANT',
  RESET: 'RESET',
  ERROR: 'ERROR',
};

const CLOSE_PATTERN = /^(tutup|selesai|oke|ok|kembali|beranda)$/i;
const CHANGE_MERCHANT_PATTERN = /^(ganti|ubah)\s+(merchant|toko|tempat)/i;

// Kata yang bukan bagian nama penerima/merchant.
const NAME_STOPWORDS = new Set([
  'nol', 'kosong', 'satu', 'se', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh',
  'delapan', 'sembilan', 'sepuluh', 'sebelas', 'belas', 'puluh', 'ratus', 'ribu',
  'juta', 'rb', 'k', 'rp', 'rupiah', 'uang', 'saldo', 'saja', 'dong', 'ya',
  'sekarang', 'tolong', 'saya', 'mau', 'ingin', 'transfer', 'kirim', 'kirimkan',
  'tf', 'ke', 'kepada', 'untuk', 'di', 'bayar', 'qris', 'nominal', 'sebesar',
]);

/**
 * Mengambil sisa teks yang berpotensi menjadi nama setelah kata angka dibuang.
 * Dipakai agar perintah seperti "Budi lima puluh ribu" tetap terbaca.
 *
 * @param {string} clean
 * @returns {string|null}
 */
function extractNameCandidate(clean) {
  const words = String(clean || '')
    .replace(/\d[\d.,]*(?:rb|ribu|jt|juta|k)?/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !/\d/.test(word) && !NAME_STOPWORDS.has(word));

  const name = words.join(' ').trim();
  return name.length >= 2 ? name : null;
}

/**
 * Memutuskan langkah transaksi berikutnya.
 *
 * @param {Object} params
 * @param {string} params.step - TRANSACTION_STEPS saat ini
 * @param {string|null} params.type - 'TRANSFER' | 'TOP_UP' | 'QRIS'
 * @param {{intent: string, amount: number|null, recipientName: string|null, merchantQuery?: string|null}} params.parsed
 * @param {string} params.clean - teks yang sudah dinormalisasi
 * @returns {{action: string, [key: string]: any}}
 */
export function decideTransactionAction({ step, type, parsed, clean }) {
  const intent = parsed?.intent || null;
  const amount = parsed?.amount ?? null;
  const recipientName = parsed?.recipientName ?? null;
  const merchantQuery = parsed?.merchantQuery ?? null;

  // 1. Pembatalan hanya ditangani bila ada transaksi aktif. Saat IDLE,
  //    kata "batal" dibiarkan ditangani registry (mis. menutup dialog).
  if (intent === 'CANCEL') {
    if (step !== TRANSACTION_STEPS.IDLE) {
      return { action: TRANSACTION_ACTIONS.CANCEL };
    }
    return { action: TRANSACTION_ACTIONS.UNHANDLED };
  }

  // 2. Tidak ada transaksi aktif: perintah transaksi memulai alur baru.
  if (step === TRANSACTION_STEPS.IDLE) {
    if (intent === 'TRANSFER') {
      return {
        action: TRANSACTION_ACTIONS.START,
        kind: 'TRANSFER',
        recipientName,
        amount,
      };
    }
    if (intent === 'TOP_UP') {
      return { action: TRANSACTION_ACTIONS.START, kind: 'TOP_UP', amount };
    }
    if (intent === 'QRIS') {
      return {
        action: TRANSACTION_ACTIONS.START,
        kind: 'QRIS',
        merchantQuery,
        amount,
      };
    }
    return { action: TRANSACTION_ACTIONS.UNHANDLED };
  }

  // 3. Menunggu nama penerima.
  if (step === TRANSACTION_STEPS.SELECTING_RECIPIENT) {
    if (intent === 'CONFIRM') {
      return {
        action: TRANSACTION_ACTIONS.ERROR,
        message:
          'Nama penerima belum dipilih. Silakan sebutkan nama penerima tujuan transfer.',
      };
    }

    const name = recipientName || extractNameCandidate(clean);

    if (!name) {
      return {
        action: TRANSACTION_ACTIONS.ERROR,
        message:
          'Nama penerima belum terbaca. Silakan sebutkan nama penerima, misalnya Siti Aminah.',
      };
    }

    return { action: TRANSACTION_ACTIONS.SET_RECIPIENT, name };
  }

  // 3b. Menunggu nama merchant QRIS.
  if (step === TRANSACTION_STEPS.SELECTING_MERCHANT) {
    if (intent === 'CONFIRM') {
      return {
        action: TRANSACTION_ACTIONS.ERROR,
        message:
          'Merchant belum dipilih. Silakan sebutkan nama merchant yang ingin dibayar.',
      };
    }

    const name = merchantQuery || extractNameCandidate(clean);

    if (!name) {
      return {
        action: TRANSACTION_ACTIONS.ERROR,
        message:
          'Nama merchant belum terbaca. Silakan sebutkan nama merchant, misalnya Sumeleh Coffee.',
      };
    }

    return { action: TRANSACTION_ACTIONS.SET_MERCHANT, name };
  }

  // 4. Menunggu nominal.
  if (step === TRANSACTION_STEPS.ENTERING_AMOUNT) {
    if (amount && amount > 0) {
      return { action: TRANSACTION_ACTIONS.SET_AMOUNT, amount };
    }
    return {
      action: TRANSACTION_ACTIONS.ERROR,
      message:
        'Nominal belum terbaca dengan jelas. Silakan sebutkan nominal angka, misalnya lima puluh ribu rupiah.',
    };
  }

  // 5. Menunggu konfirmasi pengguna.
  if (step === TRANSACTION_STEPS.AWAITING_CONFIRMATION) {
    if (intent === 'CONFIRM') {
      // Gerbang PIN berlaku untuk SEMUA jenis transaksi, termasuk isi saldo.
      return { action: TRANSACTION_ACTIONS.REQUEST_PIN };
    }

    if (intent === 'CHANGE_AMOUNT') {
      return { action: TRANSACTION_ACTIONS.CHANGE_AMOUNT };
    }

    if (intent === 'CHANGE_RECIPIENT' && type === 'TRANSFER') {
      return { action: TRANSACTION_ACTIONS.CHANGE_RECIPIENT };
    }

    if (type === 'QRIS' && CHANGE_MERCHANT_PATTERN.test(clean)) {
      return { action: TRANSACTION_ACTIONS.CHANGE_MERCHANT };
    }

    // Perintah informatif lain (mis. "cek saldo") diteruskan ke registry agar
    // pengguna tetap mendapat jawaban tanpa merusak transaksi yang tertunda.
    if (intent === 'UNKNOWN') {
      return { action: TRANSACTION_ACTIONS.UNHANDLED };
    }

    return {
      action: TRANSACTION_ACTIONS.ERROR,
      message:
        'Katakan Lanjut atau Setuju untuk melanjutkan, atau katakan Batal untuk membatalkan.',
    };
  }

  // 6. Menunggu PIN: tidak ada input suara/teks yang boleh menjadi PIN.
  if (step === TRANSACTION_STEPS.AWAITING_PIN) {
    return {
      action: TRANSACTION_ACTIONS.ERROR,
      message:
        'Demi keamanan saldo Anda, jangan menyuarakan atau mengetik PIN. Masukkan enam digit PIN menggunakan keypad pada layar.',
      security: true,
    };
  }

  // 7. Transaksi sudah selesai: tutup, atau mulai transaksi baru.
  if (
    step === TRANSACTION_STEPS.SUCCESS ||
    step === TRANSACTION_STEPS.FAILED
  ) {
    if (CLOSE_PATTERN.test(clean)) {
      return { action: TRANSACTION_ACTIONS.RESET };
    }

    if (intent === 'TRANSFER') {
      return {
        action: TRANSACTION_ACTIONS.RESTART,
        kind: 'TRANSFER',
        recipientName,
        amount,
      };
    }
    if (intent === 'TOP_UP') {
      return { action: TRANSACTION_ACTIONS.RESTART, kind: 'TOP_UP', amount };
    }
    if (intent === 'QRIS') {
      return {
        action: TRANSACTION_ACTIONS.RESTART,
        kind: 'QRIS',
        merchantQuery,
        amount,
      };
    }
  }

  return { action: TRANSACTION_ACTIONS.UNHANDLED };
}
