import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Mock localStorage untuk lingkungan uji Node
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

const {
  TRANSACTION_STEPS,
  TRANSACTION_ACTIONS,
  decideTransactionAction,
} = await import('../src/services/transactionOrchestrator.js');

const { parseVoiceCommand, normalizeText } = await import(
  '../src/services/naturalLanguageParser.js'
);

const { isPinVerified } = await import('../src/utils/pinResult.js');

/**
 * Membangun keputusan seperti yang dilakukan VoiceTransactionContext.
 * @param {string} step
 * @param {string|null} type
 * @param {string} text
 */
function decide(step, type, text) {
  return decideTransactionAction({
    step,
    type,
    parsed: parseVoiceCommand(text),
    clean: normalizeText(text),
  });
}

describe('Orkestrasi Transaksi - Gerbang Konfirmasi dan PIN', () => {
  beforeEach(() => {
    store.clear();
  });

  it('memulai transfer dari keadaan IDLE', () => {
    const decision = decide(TRANSACTION_STEPS.IDLE, null, 'transfer lima puluh ribu ke Budi');

    assert.equal(decision.action, TRANSACTION_ACTIONS.START);
    assert.equal(decision.kind, 'TRANSFER');
    assert.equal(decision.amount, 50000);
    assert.equal(decision.recipientName, 'budi');
  });

  it('meminta PIN untuk transfer setelah konfirmasi', () => {
    const decision = decide(
      TRANSACTION_STEPS.AWAITING_CONFIRMATION,
      'TRANSFER',
      'lanjut'
    );

    assert.equal(decision.action, TRANSACTION_ACTIONS.REQUEST_PIN);
  });

  it('meminta PIN untuk pembayaran QRIS setelah konfirmasi', () => {
    const decision = decide(
      TRANSACTION_STEPS.AWAITING_CONFIRMATION,
      'QRIS',
      'setuju'
    );

    assert.equal(decision.action, TRANSACTION_ACTIONS.REQUEST_PIN);
  });

  it('meminta PIN untuk isi saldo setelah konfirmasi', () => {
    // Regresi: top up sebelumnya melewati PIN tanpa konfirmasi eksplisit.
    const decision = decide(
      TRANSACTION_STEPS.AWAITING_CONFIRMATION,
      'TOP_UP',
      'setuju'
    );

    assert.equal(decision.action, TRANSACTION_ACTIONS.REQUEST_PIN);
  });

  it('tidak pernah menganggap PIN sebagai perintah saat menunggu PIN', () => {
    const decision = decide(TRANSACTION_STEPS.AWAITING_PIN, 'TRANSFER', '123456');

    assert.equal(decision.action, TRANSACTION_ACTIONS.ERROR);
    assert.equal(decision.security, true);
    assert.match(decision.message, /keypad/i);
    assert.equal(decision.action === TRANSACTION_ACTIONS.REQUEST_PIN, false);
  });

  it('menolak konfirmasi tanpa penerima terpilih', () => {
    const decision = decide(
      TRANSACTION_STEPS.SELECTING_RECIPIENT,
      'TRANSFER',
      'lanjut'
    );

    assert.equal(decision.action, TRANSACTION_ACTIONS.ERROR);
    assert.match(decision.message, /penerima/i);
  });

  it('menolak nominal yang dikirim tanpa nama penerima', () => {
    const decision = decide(
      TRANSACTION_STEPS.SELECTING_RECIPIENT,
      'TRANSFER',
      'lima puluh ribu'
    );

    assert.equal(decision.action, TRANSACTION_ACTIONS.ERROR);
    assert.match(decision.message, /nama penerima/i);
  });

  it('menolak konfirmasi tanpa merchant terpilih', () => {
    const decision = decide(
      TRANSACTION_STEPS.SELECTING_MERCHANT,
      'QRIS',
      'lanjut'
    );

    assert.equal(decision.action, TRANSACTION_ACTIONS.ERROR);
    assert.match(decision.message, /merchant/i);
  });

  it('mengubah nominal dan penerima saat menunggu konfirmasi', () => {
    const amount = decide(
      TRANSACTION_STEPS.AWAITING_CONFIRMATION,
      'TRANSFER',
      'ganti nominal'
    );
    assert.equal(amount.action, TRANSACTION_ACTIONS.CHANGE_AMOUNT);

    const recipient = decide(
      TRANSACTION_STEPS.AWAITING_CONFIRMATION,
      'TRANSFER',
      'ganti penerima'
    );
    assert.equal(recipient.action, TRANSACTION_ACTIONS.CHANGE_RECIPIENT);

    const merchant = decide(
      TRANSACTION_STEPS.AWAITING_CONFIRMATION,
      'QRIS',
      'ganti merchant'
    );
    assert.equal(merchant.action, TRANSACTION_ACTIONS.CHANGE_MERCHANT);
  });

  it('membatalkan transaksi aktif tetapi tidak merebut kata batal saat IDLE', () => {
    const active = decide(TRANSACTION_STEPS.ENTERING_AMOUNT, 'TRANSFER', 'batal');
    assert.equal(active.action, TRANSACTION_ACTIONS.CANCEL);

    const idle = decide(TRANSACTION_STEPS.IDLE, null, 'batal');
    assert.equal(idle.action, TRANSACTION_ACTIONS.UNHANDLED);
  });

  it('menutup transaksi selesai dan memulai transaksi baru', () => {
    const close = decide(TRANSACTION_STEPS.SUCCESS, 'TRANSFER', 'selesai');
    assert.equal(close.action, TRANSACTION_ACTIONS.RESET);

    const restart = decide(TRANSACTION_STEPS.FAILED, 'TRANSFER', 'transfer sepuluh ribu ke Budi');
    assert.equal(restart.action, TRANSACTION_ACTIONS.RESTART);
    assert.equal(restart.kind, 'TRANSFER');
    assert.equal(restart.amount, 10000);
  });

  it('tidak menangani perintah non-transaksi', () => {
    const decision = decide(TRANSACTION_STEPS.IDLE, null, 'cek saldo');
    assert.equal(decision.action, TRANSACTION_ACTIONS.UNHANDLED);
  });
});

describe('Orkestrasi Transaksi - Klarifikasi dan Perintah Informatif', () => {
  it('mengambil nama penerima tanpa menyertakan sufiks nominal', () => {
    const decision = decide(TRANSACTION_STEPS.SELECTING_RECIPIENT, 'TRANSFER', 'andi 50rb');
    assert.equal(decision.action, TRANSACTION_ACTIONS.SET_RECIPIENT);
    assert.equal(decision.name, 'andi');
  });

  it('meminta nama penerima bila hanya nominal yang disebut', () => {
    const decision = decide(TRANSACTION_STEPS.SELECTING_RECIPIENT, 'TRANSFER', 'lima puluh ribu');
    assert.equal(decision.action, TRANSACTION_ACTIONS.ERROR);
    assert.match(decision.message, /nama penerima/i);
  });

  it('tidak menebak nama merchant dari kata umum', () => {
    const decision = decide(TRANSACTION_STEPS.SELECTING_MERCHANT, 'QRIS', 'bayar qris');
    assert.equal(decision.action, TRANSACTION_ACTIONS.ERROR);
    assert.match(decision.message, /merchant/i);
  });

  it('meneruskan perintah informatif saat menunggu konfirmasi', () => {
    const decision = decide(TRANSACTION_STEPS.AWAITING_CONFIRMATION, 'TRANSFER', 'cek saldo');
    assert.equal(decision.action, TRANSACTION_ACTIONS.UNHANDLED);
  });

  it('tidak pernah menerima PIN lewat suara atau teks', () => {
    const decision = decide(TRANSACTION_STEPS.AWAITING_PIN, 'TRANSFER', '123456');
    assert.equal(decision.action, TRANSACTION_ACTIONS.ERROR);
    assert.equal(decision.security, true);
    assert.match(decision.message, /keypad/i);
  });
});

describe('Verifikasi PIN - Kontrak Hasil AuthContext', () => {
  it('membaca objek { success } dengan benar', () => {
    // Regresi PIN bypass: objek selalu truthy jika dipakai langsung.
    assert.equal(isPinVerified({ success: false, message: 'salah' }), false);
    assert.equal(isPinVerified({ success: true }), true);
    assert.equal(isPinVerified({ message: 'tanpa flag' }), false);
    assert.equal(isPinVerified(undefined), false);
    assert.equal(isPinVerified('false'), false);
  });
});
