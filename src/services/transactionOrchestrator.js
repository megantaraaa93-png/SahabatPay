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
    if (amount && !recipientName) {
      return {
        action: TRANSACTION_ACTIONS.ERROR,
        message:
          'Sebutkan nama penerima terlebih dahulu. Contoh: transfer lima puluh ribu ke Budi.',
      };
    }

    if (intent === 'CONFIRM') {
      return {
        action: TRANSACTION_ACTIONS.ERROR,
        message:
          'Nama penerima belum dipilih. Silakan sebutkan nama penerima tujuan transfer.',
      };
    }

    const name = recipientName || clean.replace(/^(ke|untuk|kepada)\s+/i, '');
    return { action: TRANSACTION_ACTIONS.SET_RECIPIENT, name };
  }

  // 3b. Menunggu nama merchant QRIS.
  if (step === TRANSACTION_STEPS.SELECTING_MERCHANT) {
    if (amount && !merchantQuery) {
      return {
        action: TRANSACTION_ACTIONS.ERROR,
        message:
          'Sebutkan nama merchant terlebih dahulu. Contoh: bayar QRIS dua puluh lima ribu di Sumeleh Coffee.',
      };
    }

    if (intent === 'CONFIRM') {
      return {
        action: TRANSACTION_ACTIONS.ERROR,
        message:
          'Merchant belum dipilih. Silakan sebutkan nama merchant yang ingin dibayar.',
      };
    }

    const name = merchantQuery || clean.replace(/^(di|ke|kepada|merchant)\s+/i, '');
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
