import { createContext, useContext, useState, useRef, useCallback, useEffect } from 'react';
import { useAuth } from './AuthContext';
import { useWallet } from './WalletContext';
import { useA11y } from './A11yContext';
import { useAudioGuidance } from '../hooks/useAudioGuidance';
import { parseVoiceCommand, parseIndonesianAmount, normalizeText } from '../services/naturalLanguageParser';
import { matchRecipient } from '../services/voiceRecipientMatcher';
import { validateMerchant, findMerchants } from '../services/merchantService';
import { formatRupiah } from '../utils/formatCurrency';
import { validateTransactionAmount } from '../utils/transactionUtils';
import { isPinVerified } from '../utils/pinResult';
import {
  TRANSACTION_STEPS,
  TRANSACTION_ACTIONS,
  decideTransactionAction,
} from '../services/transactionOrchestrator';

export const VoiceTransactionContext = createContext(null);

// Tahapan transaksi didefinisikan pada modul orkestrasi murni agar dapat
// diuji tanpa React, lalu diekspor ulang untuk kompatibilitas komponen.
export { TRANSACTION_STEPS };

const DEFAULT_TOPUP_METHOD = {
  id: 'virtual_account',
  name: 'Virtual Account Instan (VA)',
  code: '8801-9923-4567-8901',
};

const MAX_PIN_ATTEMPTS = 3;

const IDLE_STATE = {
  type: null, // 'TRANSFER' | 'TOP_UP' | 'QRIS'
  step: TRANSACTION_STEPS.IDLE,
  recipient: null, // { name, phone, alias, ... }
  merchant: null, // { merchantId, merchantName, ... } untuk QRIS
  amount: null,
  notes: '',
  paymentMethod: DEFAULT_TOPUP_METHOD,
  candidates: [], // jika ambigu
  error: null,
  result: null,
};

function buildIdempotencyKey(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
}

export function VoiceTransactionProvider({ children }) {
  const { user, verifyTransactionPin } = useAuth();
  const { balance, transfer, topUp, payQris } = useWallet();
  const { isAudioMode } = useA11y();
  const { speakText, playSuccessSound, playErrorSound } = useAudioGuidance();

  // State utama transaksi suara
  const [txState, setTxState] = useState(IDLE_STATE);

  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [pinAttempts, setPinAttempts] = useState(0);

  // Ref untuk sinkronisasi state di dalam listener callback tanpa stale closure
  const txStateRef = useRef(txState);
  txStateRef.current = txState;

  // Idempotency key dibuat sekali per percobaan transaksi, bukan setiap kali
  // modal PIN dibuka, agar retry manual tetap terlindungi dari duplikasi.
  const idempotencyKeyRef = useRef(null);

  // Penanda PIN terakhir yang diproses, untuk mencegah eksekusi ganda.
  const lastPinSubmitRef = useRef({ pin: null, at: 0 });

  const resetTransaction = useCallback((reason = null) => {
    setIsPinModalOpen(false);
    setPinAttempts(0);
    idempotencyKeyRef.current = null;
    lastPinSubmitRef.current = { pin: null, at: 0 };
    setTxState(IDLE_STATE);
    if (reason && isAudioMode) {
      speakText(reason);
    }
  }, [isAudioMode, speakText]);

  /**
   * Memulai alur Transfer dengan parameter opsional
   */
  const initiateTransfer = useCallback((recipientParam = null, amountParam = null) => {
    if (!user) {
      playErrorSound();
      speakText('Silakan masuk ke akun terlebih dahulu untuk melakukan transfer.');
      return;
    }

    let resolvedRecipient = null;
    let candidates = [];

    // Jika penerima berupa objek utuh
    if (recipientParam && typeof recipientParam === 'object') {
      resolvedRecipient = recipientParam;
    } else if (recipientParam && typeof recipientParam === 'string') {
      // Cari dengan voiceRecipientMatcher
      const match = matchRecipient(recipientParam, user);
      if (match.status === 'EXACT' || match.status === 'SINGLE_MATCH') {
        resolvedRecipient = match.recipient;
      } else if (match.status === 'AMBIGUOUS') {
        candidates = match.matches;
      } else {
        // NOT_FOUND
        playErrorSound();
        speakText(`Penerima bernama ${recipientParam} tidak ditemukan di daftar kontak Anda.`);
        setTxState({
          ...IDLE_STATE,
          type: 'TRANSFER',
          step: TRANSACTION_STEPS.SELECTING_RECIPIENT,
          amount: amountParam,
          error: `Penerima ${recipientParam} tidak ditemukan.`,
        });
        return;
      }
    }

    if (candidates.length > 1) {
      // Ambigu: minta klarifikasi
      const candidateNames = candidates.map((c) => c.name).slice(0, 3).join(' atau ');
      playSuccessSound();
      speakText(`Ditemukan beberapa penerima yang mirip: ${candidateNames}. Silakan sebutkan dengan lebih jelas.`);
      setTxState({
        ...IDLE_STATE,
        type: 'TRANSFER',
        step: TRANSACTION_STEPS.SELECTING_RECIPIENT,
        amount: amountParam,
        candidates,
      });
      return;
    }

    if (!resolvedRecipient) {
      // Belum ada penerima
      playSuccessSound();
      speakText('Siapa nama penerima yang ingin Anda tuju?');
      setTxState({
        ...IDLE_STATE,
        type: 'TRANSFER',
        step: TRANSACTION_STEPS.SELECTING_RECIPIENT,
        amount: amountParam,
      });
      return;
    }

    // Penerima ditemukan
    if (!amountParam || amountParam <= 0) {
      // Minta nominal
      playSuccessSound();
      speakText(`Penerima ${resolvedRecipient.name || resolvedRecipient.alias} dipilih. Berapa nominal yang ingin Anda transfer?`);
      setTxState({
        ...IDLE_STATE,
        type: 'TRANSFER',
        step: TRANSACTION_STEPS.ENTERING_AMOUNT,
        recipient: resolvedRecipient,
      });
      return;
    }

    // Validasi nominal dan saldo
    const val = validateTransactionAmount(amountParam, { minAmount: 10000, maxAmount: 10000000 });
    if (!val.isValid) {
      playErrorSound();
      speakText(`Nominal tidak valid: ${val.error}. Silakan sebutkan nominal baru minimal sepuluh ribu rupiah.`);
      setTxState({
        ...IDLE_STATE,
        type: 'TRANSFER',
        step: TRANSACTION_STEPS.ENTERING_AMOUNT,
        recipient: resolvedRecipient,
        error: val.error,
      });
      return;
    }

    if (amountParam > balance) {
      playErrorSound();
      speakText(`Saldo Anda tidak mencukupi untuk mentransfer ${formatRupiah(amountParam)}. Saldo Anda saat ini ${formatRupiah(balance)}.`);
      setTxState({
        ...IDLE_STATE,
        type: 'TRANSFER',
        step: TRANSACTION_STEPS.ENTERING_AMOUNT,
        recipient: resolvedRecipient,
        error: 'Saldo tidak mencukupi.',
      });
      return;
    }

    // Lengkap! Masuk ke AWAITING_CONFIRMATION
    idempotencyKeyRef.current = buildIdempotencyKey('voice_tf');
    playSuccessSound();
    speakText(
      `Konfirmasi: Anda akan mentransfer ${formatRupiah(amountParam)} ke ${resolvedRecipient.name || resolvedRecipient.alias}. Katakan Lanjut atau Setuju untuk konfirmasi, atau Batal untuk membatalkan.`
    );
    setTxState({
      ...IDLE_STATE,
      type: 'TRANSFER',
      step: TRANSACTION_STEPS.AWAITING_CONFIRMATION,
      recipient: resolvedRecipient,
      amount: amountParam,
      notes: 'Transfer via Asisten SahabatPay',
    });
  }, [user, balance, playSuccessSound, playErrorSound, speakText]);

  /**
   * Memulai alur Top Up dengan nominal
   */
  const initiateTopUp = useCallback((amountParam = null) => {
    if (!user) {
      playErrorSound();
      speakText('Silakan masuk ke akun terlebih dahulu untuk melakukan isi saldo.');
      return;
    }

    if (!amountParam || amountParam <= 0) {
      playSuccessSound();
      speakText('Berapa nominal isi saldo yang Anda inginkan?');
      setTxState({
        ...IDLE_STATE,
        type: 'TOP_UP',
        step: TRANSACTION_STEPS.ENTERING_AMOUNT,
        paymentMethod: DEFAULT_TOPUP_METHOD,
      });
      return;
    }

    const val = validateTransactionAmount(amountParam, { minAmount: 10000, maxAmount: 10000000 });
    if (!val.isValid) {
      playErrorSound();
      speakText(`Nominal isi saldo tidak valid: ${val.error}. Minimal sepuluh ribu rupiah.`);
      setTxState({
        ...IDLE_STATE,
        type: 'TOP_UP',
        step: TRANSACTION_STEPS.ENTERING_AMOUNT,
        paymentMethod: DEFAULT_TOPUP_METHOD,
        error: val.error,
      });
      return;
    }

    // Masuk ke AWAITING_CONFIRMATION
    idempotencyKeyRef.current = buildIdempotencyKey('voice_topup');
    playSuccessSound();
    speakText(
      `Konfirmasi isi saldo sebesar ${formatRupiah(amountParam)} menggunakan ${DEFAULT_TOPUP_METHOD.name}. Katakan Setuju atau Lanjut untuk melanjutkan ke verifikasi PIN, atau Batal untuk membatalkan.`
    );
    setTxState({
      ...IDLE_STATE,
      type: 'TOP_UP',
      step: TRANSACTION_STEPS.AWAITING_CONFIRMATION,
      amount: amountParam,
      paymentMethod: DEFAULT_TOPUP_METHOD,
    });
  }, [user, playSuccessSound, playErrorSound, speakText]);

  /**
   * Memulai alur pembayaran QRIS.
   *
   * @param {string|Object|null} merchantParam - nama/kode merchant, atau objek merchant
   * @param {number|null} amountParam - nominal pembayaran
   */
  const initiateQris = useCallback((merchantParam = null, amountParam = null) => {
    if (!user) {
      playErrorSound();
      speakText('Silakan masuk ke akun terlebih dahulu untuk melakukan pembayaran QRIS.');
      return;
    }

    let resolvedMerchant = null;

    if (merchantParam) {
      if (typeof merchantParam === 'object') {
        const check = validateMerchant(merchantParam);

        if (!check.isValid) {
          playErrorSound();
          speakText(`${check.error} Silakan sebutkan nama merchant demo lain, misalnya Sumeleh Coffee atau Minimarket Sahabat.`);
          setTxState({
            ...IDLE_STATE,
            type: 'QRIS',
            step: TRANSACTION_STEPS.SELECTING_MERCHANT,
            amount: amountParam,
            error: check.error,
          });
          return;
        }

        resolvedMerchant = check.merchant;
      } else {
        const found = findMerchants(merchantParam);
        const activeMerchants = found.filter((m) => m.status === 'active');

        // Jangan menebak bila nama merchant cocok dengan lebih dari satu toko.
        if (activeMerchants.length > 1) {
          const names = activeMerchants.map((m) => m.merchantName);
          playSuccessSound();
          speakText(
            `Ada beberapa merchant yang mirip: ${names
              .slice(0, 3)
              .join(', ')}. Silakan sebutkan nama merchant dengan lebih jelas.`
          );
          setTxState({
            ...IDLE_STATE,
            type: 'QRIS',
            step: TRANSACTION_STEPS.SELECTING_MERCHANT,
            amount: amountParam,
            candidates: activeMerchants,
          });
          return;
        }

        if (activeMerchants.length === 1) {
          resolvedMerchant = activeMerchants[0];
        } else if (found.length > 0) {
          const inactive = found[0];
          playErrorSound();
          speakText(
            `Merchant ${inactive.merchantName} saat ini sedang nonaktif dan tidak dapat menerima pembayaran.`
          );
          setTxState({
            ...IDLE_STATE,
            type: 'QRIS',
            step: TRANSACTION_STEPS.SELECTING_MERCHANT,
            amount: amountParam,
            error: `Merchant "${inactive.merchantName}" sedang nonaktif.`,
          });
          return;
        } else {
          playErrorSound();
          speakText(
            'Merchant tidak terdaftar. Silakan sebutkan nama merchant demo, misalnya Sumeleh Coffee, Minimarket Sahabat, atau Kantin Kampus.'
          );
          setTxState({
            ...IDLE_STATE,
            type: 'QRIS',
            step: TRANSACTION_STEPS.SELECTING_MERCHANT,
            amount: amountParam,
            error: 'Merchant tidak terdaftar.',
          });
          return;
        }
      }
    }

    if (!resolvedMerchant) {
      playSuccessSound();
      speakText(
        'Merchant mana yang ingin Anda bayar? Sebutkan nama merchant demo, misalnya Sumeleh Coffee, Minimarket Sahabat, atau Kantin Kampus.'
      );
      setTxState({
        ...IDLE_STATE,
        type: 'QRIS',
        step: TRANSACTION_STEPS.SELECTING_MERCHANT,
        amount: amountParam,
      });
      return;
    }

    if (!amountParam || amountParam <= 0) {
      playSuccessSound();
      speakText(
        `Merchant ${resolvedMerchant.merchantName} dipilih. Berapa nominal pembayaran yang ingin Anda lakukan?`
      );
      setTxState({
        ...IDLE_STATE,
        type: 'QRIS',
        step: TRANSACTION_STEPS.ENTERING_AMOUNT,
        merchant: resolvedMerchant,
      });
      return;
    }

    const val = validateTransactionAmount(amountParam, { minAmount: 10000, maxAmount: 10000000 });
    if (!val.isValid) {
      playErrorSound();
      speakText(`Nominal pembayaran tidak valid: ${val.error}. Silakan sebutkan nominal baru minimal sepuluh ribu rupiah.`);
      setTxState({
        ...IDLE_STATE,
        type: 'QRIS',
        step: TRANSACTION_STEPS.ENTERING_AMOUNT,
        merchant: resolvedMerchant,
        error: val.error,
      });
      return;
    }

    if (amountParam > balance) {
      playErrorSound();
      speakText(
        `Saldo Anda tidak mencukupi untuk membayar ${formatRupiah(amountParam)}. Saldo Anda saat ini ${formatRupiah(balance)}.`
      );
      setTxState({
        ...IDLE_STATE,
        type: 'QRIS',
        step: TRANSACTION_STEPS.ENTERING_AMOUNT,
        merchant: resolvedMerchant,
        error: 'Saldo tidak mencukupi.',
      });
      return;
    }

    idempotencyKeyRef.current = buildIdempotencyKey('voice_qris');
    playSuccessSound();
    speakText(
      `Konfirmasi pembayaran QRIS sebesar ${formatRupiah(amountParam)} kepada ${resolvedMerchant.merchantName}. Katakan Lanjut atau Setuju untuk melanjutkan ke verifikasi PIN, atau Batal untuk membatalkan.`
    );
    setTxState({
      ...IDLE_STATE,
      type: 'QRIS',
      step: TRANSACTION_STEPS.AWAITING_CONFIRMATION,
      merchant: resolvedMerchant,
      amount: amountParam,
    });
  }, [user, balance, playSuccessSound, playErrorSound, speakText]);

  /**
   * Handler saat PIN selesai diinput pada keypad (AccessiblePinInput atau GiantKeypad)
   */
  const handlePinSubmit = useCallback(async (pinInput) => {
    const cur = txStateRef.current;
    if (cur.step !== TRANSACTION_STEPS.AWAITING_PIN) return;

    if (!pinInput || pinInput.length !== 6) {
      playErrorSound();
      speakText('PIN harus berjumlah enam digit.');
      return;
    }

    // Cegah PIN yang sama diproses dua kali (mis. pengiriman ganda dari keypad),
    // agar transaksi seperti isi saldo tidak dieksekusi berulang.
    const now = Date.now();
    const last = lastPinSubmitRef.current;
    if (last.pin === pinInput && now - last.at < 1500) {
      return;
    }
    lastPinSubmitRef.current = { pin: pinInput, at: now };

    // verifyTransactionPin mengembalikan objek { success, message }.
    const pinCheck = await verifyTransactionPin(pinInput);

    if (!isPinVerified(pinCheck)) {
      const nextAttempts = pinAttempts + 1;
      setPinAttempts(nextAttempts);
      playErrorSound();

      if (nextAttempts >= MAX_PIN_ATTEMPTS) {
        speakText('PIN salah tiga kali. Transaksi dibatalkan demi keamanan.');
        resetTransaction();
      } else {
        speakText(
          `PIN salah. Anda memiliki ${MAX_PIN_ATTEMPTS - nextAttempts} kesempatan lagi. Silakan coba lagi.`
        );
      }
      return;
    }

    // PIN Benar -> Eksekusi Transaksi
    setPinAttempts(0);
    setIsPinModalOpen(false);
    setTxState((prev) => ({ ...prev, step: TRANSACTION_STEPS.PROCESSING }));
    speakText('PIN berhasil diverifikasi. Memproses transaksi Anda...');

    const idempotencyKey = idempotencyKeyRef.current || buildIdempotencyKey('voice_tx');
    idempotencyKeyRef.current = idempotencyKey;

    if (cur.type === 'TRANSFER') {
      try {
        const res = await transfer(cur.recipient, cur.amount, cur.notes, idempotencyKey);

        if (res.success) {
          playSuccessSound();
          const succMsg = `Transfer sebesar ${formatRupiah(cur.amount)} ke ${cur.recipient.name || cur.recipient.alias} berhasil dilakukan. Sisa saldo Anda ${formatRupiah(res.newBalance)}.`;
          speakText(succMsg);
          setTxState({
            ...IDLE_STATE,
            type: 'TRANSFER',
            step: TRANSACTION_STEPS.SUCCESS,
            recipient: cur.recipient,
            amount: cur.amount,
            notes: cur.notes,
            result: res,
          });
        } else {
          playErrorSound();
          speakText(`Transfer gagal: ${res.error || 'Terjadi kesalahan sistem.'}`);
          setTxState({
            ...IDLE_STATE,
            type: 'TRANSFER',
            step: TRANSACTION_STEPS.FAILED,
            recipient: cur.recipient,
            amount: cur.amount,
            notes: cur.notes,
            error: res.error,
          });
        }
      } catch (err) {
        playErrorSound();
        speakText('Terjadi kendala saat memproses transfer.');
        setTxState((prev) => ({ ...prev, step: TRANSACTION_STEPS.FAILED, error: err.message }));
      }
      return;
    }

    if (cur.type === 'QRIS') {
      try {
        const res = await payQris(cur.merchant, cur.amount, idempotencyKey);

        if (res.success) {
          playSuccessSound();
          speakText(
            `Pembayaran sebesar ${formatRupiah(cur.amount)} kepada ${cur.merchant.merchantName} berhasil. Sisa saldo Anda ${formatRupiah(res.newBalance)}.`
          );
          setTxState({
            ...IDLE_STATE,
            type: 'QRIS',
            step: TRANSACTION_STEPS.SUCCESS,
            merchant: cur.merchant,
            amount: cur.amount,
            result: res,
          });
        } else {
          playErrorSound();
          speakText(`Pembayaran gagal: ${res.error || 'Terjadi kesalahan sistem.'}`);
          setTxState({
            ...IDLE_STATE,
            type: 'QRIS',
            step: TRANSACTION_STEPS.FAILED,
            merchant: cur.merchant,
            amount: cur.amount,
            error: res.error,
          });
        }
      } catch (err) {
        playErrorSound();
        speakText('Terjadi kendala saat memproses pembayaran QRIS.');
        setTxState((prev) => ({ ...prev, step: TRANSACTION_STEPS.FAILED, error: err.message }));
      }
      return;
    }

    if (cur.type === 'TOP_UP') {
      try {
        const res = await topUp(cur.amount, cur.paymentMethod.name, {
          methodId: cur.paymentMethod.id,
          code: cur.paymentMethod.code,
        });

        if (res.success) {
          playSuccessSound();
          speakText(
            `Pengisian saldo sebesar ${formatRupiah(cur.amount)} berhasil. Saldo Anda sekarang ${formatRupiah(res.newBalance)}.`
          );
          setTxState({
            ...IDLE_STATE,
            type: 'TOP_UP',
            step: TRANSACTION_STEPS.SUCCESS,
            amount: cur.amount,
            paymentMethod: cur.paymentMethod,
            result: res,
          });
        } else {
          playErrorSound();
          speakText(`Top up gagal: ${res.error || 'Terjadi kesalahan sistem.'}`);
          setTxState({
            ...IDLE_STATE,
            type: 'TOP_UP',
            step: TRANSACTION_STEPS.FAILED,
            amount: cur.amount,
            paymentMethod: cur.paymentMethod,
            error: res.error,
          });
        }
      } catch (err) {
        playErrorSound();
        speakText('Terjadi kendala saat memproses pengisian saldo.');
        setTxState((prev) => ({ ...prev, step: TRANSACTION_STEPS.FAILED, error: err.message }));
      }
    }
  }, [
    verifyTransactionPin,
    pinAttempts,
    transfer,
    payQris,
    topUp,
    playSuccessSound,
    playErrorSound,
    speakText,
    resetTransaction,
  ]);

  /**
   * Mengolah input perintah (suara maupun teks) ketika transaksi sedang
   * berlangsung atau menerima perintah transaksi baru.
   *
   * Mengembalikan `true` jika perintah ditangani oleh orchestrator, `false`
   * jika diteruskan ke command registry normal.
   *
   * @param {string} rawText
   * @returns {boolean}
   */
  const handleVoiceInput = useCallback((rawText) => {
    const cur = txStateRef.current;
    const parsed = parseVoiceCommand(rawText);
    const clean = normalizeText(rawText);

    // parseVoiceCommand sudah mengekstrak nominal, tetapi frasa angka murni
    // ("lima puluh ribu") tetap dicadangkan ke parser nominal.
    const resolvedAmount = parsed.amount || parseIndonesianAmount(clean);

    const decision = decideTransactionAction({
      step: cur.step,
      type: cur.type,
      parsed: { ...parsed, amount: resolvedAmount },
      clean,
    });

    const startByKind = (kind, payload, isRestart = false) => {
      if (isRestart) resetTransaction();

      if (kind === 'TRANSFER') {
        initiateTransfer(payload.recipientName, payload.amount);
      } else if (kind === 'TOP_UP') {
        initiateTopUp(payload.amount);
      } else if (kind === 'QRIS') {
        initiateQris(payload.merchantQuery, payload.amount);
      }
    };

    switch (decision.action) {
      case TRANSACTION_ACTIONS.CANCEL:
        playSuccessSound();
        resetTransaction('Aktivitas transaksi telah dibatalkan.');
        return true;

      case TRANSACTION_ACTIONS.START:
        startByKind(decision.kind, decision, false);
        return true;

      case TRANSACTION_ACTIONS.RESTART:
        startByKind(decision.kind, decision, true);
        return true;

      case TRANSACTION_ACTIONS.SET_RECIPIENT:
        initiateTransfer(decision.name, cur.amount);
        return true;

      case TRANSACTION_ACTIONS.SET_MERCHANT:
        initiateQris(decision.name, cur.amount);
        return true;

      case TRANSACTION_ACTIONS.SET_AMOUNT:
        if (cur.type === 'TRANSFER') {
          initiateTransfer(cur.recipient, decision.amount);
        } else if (cur.type === 'TOP_UP') {
          initiateTopUp(decision.amount);
        } else if (cur.type === 'QRIS') {
          initiateQris(cur.merchant, decision.amount);
        }
        return true;

      case TRANSACTION_ACTIONS.REQUEST_PIN:
        // Satu-satunya gerbang menuju eksekusi transaksi. PIN hanya dapat
        // dimasukkan melalui keypad layar (AccessiblePinInput).
        playSuccessSound();
        setTxState((prev) => ({ ...prev, step: TRANSACTION_STEPS.AWAITING_PIN }));
        setIsPinModalOpen(true);
        speakText(
          'Silakan masukkan enam digit PIN transaksi Anda secara rahasia melalui keypad di layar.'
        );
        return true;

      case TRANSACTION_ACTIONS.CHANGE_AMOUNT:
        setTxState((prev) => ({ ...prev, step: TRANSACTION_STEPS.ENTERING_AMOUNT }));
        speakText('Silakan sebutkan nominal baru yang Anda inginkan.');
        return true;

      case TRANSACTION_ACTIONS.CHANGE_RECIPIENT:
        setTxState((prev) => ({
          ...prev,
          step: TRANSACTION_STEPS.SELECTING_RECIPIENT,
          recipient: null,
        }));
        speakText('Silakan sebutkan nama penerima baru.');
        return true;

      case TRANSACTION_ACTIONS.CHANGE_MERCHANT:
        setTxState((prev) => ({
          ...prev,
          step: TRANSACTION_STEPS.SELECTING_MERCHANT,
          merchant: null,
        }));
        speakText('Silakan sebutkan nama merchant baru.');
        return true;

      case TRANSACTION_ACTIONS.RESET:
        resetTransaction();
        return true;

      case TRANSACTION_ACTIONS.ERROR:
        playErrorSound();
        speakText(decision.message);
        return true;

      default:
        return false; // bukan transaksi, teruskan ke command registry
    }
  }, [
    initiateTransfer,
    initiateTopUp,
    initiateQris,
    resetTransaction,
    playSuccessSound,
    playErrorSound,
    speakText,
  ]);

  // Sinkronkan idempotency key saat state berpindah ke fase akhir.
  useEffect(() => {
    if (txState.step === TRANSACTION_STEPS.IDLE) {
      idempotencyKeyRef.current = null;
    }
  }, [txState.step]);

  return (
    <VoiceTransactionContext.Provider
      value={{
        txState,
        isPinModalOpen,
        pinAttempts,
        maxPinAttempts: MAX_PIN_ATTEMPTS,
        initiateTransfer,
        initiateTopUp,
        initiateQris,
        handleVoiceInput,
        handlePinSubmit,
        resetTransaction,
        setIsPinModalOpen,
      }}
    >
      {children}
    </VoiceTransactionContext.Provider>
  );
}

export function useVoiceTransaction() {
  const context = useContext(VoiceTransactionContext);
  if (!context) {
    throw new Error('useVoiceTransaction must be used within a VoiceTransactionProvider');
  }
  return context;
}
