import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  ChevronRight,
  CirclePlus,
  Lock,
  QrCode,
  User,
} from 'lucide-react';
import { useA11y } from '../../context/A11yContext';
import { useAuth } from '../../context/AuthContext';
import { useWallet } from '../../context/WalletContext';
import { useAudioGuidance } from '../../hooks/useAudioGuidance';
import { getSavedRecipients } from '../../services/recipientService';
import { getAllMerchants } from '../../services/merchantService';
import { validateTransactionAmount, maskPhoneNumber } from '../../utils/transactionUtils';
import { formatRupiah, formatTanggal } from '../../utils/formatCurrency';
import AccessiblePinInput from '../a11y/AccessiblePinInput';
import GiantKeypad from '../a11y/GiantKeypad';
import Modal from '../common/Modal';

/**
 * Panel Transaksi Easy Mode.
 *
 * Satu panel untuk tiga transaksi (Transfer, Isi Saldo, QRIS):
 * pilih aksi -> isi formulir pada panel yang sama -> tinjau -> PIN.
 *
 * Mekanisme transaksi tidak diubah: tetap memakai WalletContext (transfer,
 * topUp, payQris) dengan idempotency key, verifikasi PIN dari AuthContext,
 * serta AccessiblePinInput sebagai satu-satunya kanal PIN.
 */

const TRANSFER_PRESETS = [10000, 20000, 50000, 100000];
const TOPUP_PRESETS = [10000, 20000, 50000, 100000, 200000, 500000];

const PAYMENT_METHODS = [
  {
    id: 'virtual_account',
    name: 'Virtual Account Instan (VA)',
    code: '8801-9923-4567-8901',
    hint: 'Bayar lewat menu Virtual Account perbankan.',
  },
  {
    id: 'bank_transfer',
    name: 'Transfer Bank (BCA, Mandiri, BNI, BRI)',
    code: 'BANK-SIMULASI',
    hint: 'Transfer ke rekening penampung simulasi.',
  },
  {
    id: 'retail_store',
    name: 'Gerai Retail (Indomaret / Alfamart)',
    code: 'SP-RETAIL-88992',
    hint: 'Tunjukkan kode pembayaran ke kasir gerai.',
  },
];

const MAX_PIN_ATTEMPTS = 3;

const ACTIONS = [
  {
    id: 'transfer',
    label: 'Transfer',
    description: 'Kirim saldo ke pengguna lain',
    Icon: ArrowLeftRight,
    iconBg: 'bg-brand-forest',
  },
  {
    id: 'topup',
    label: 'Isi Saldo',
    description: 'Tambahkan saldo dompet Anda',
    Icon: CirclePlus,
    iconBg: 'bg-brand-emerald',
  },
  {
    id: 'qris',
    label: 'Bayar QRIS',
    description: 'Bayar di merchant atau kasir',
    Icon: QrCode,
    iconBg: 'bg-amber-500',
  },
];

function buildIdempotencyKey(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
}

export default function EasyTransactionPanel() {
  const { isEasyMode } = useA11y();
  const { user, getAvailableRecipients, verifyTransactionPin } = useAuth();
  const { balance, transfer, topUp, payQris } = useWallet();
  const { speakText, stopSpeech, playSuccessSound, playErrorSound } = useAudioGuidance();

  const userId = user?.id || user?.phone || '';

  // 'choose' | 'form' | 'review' | 'result'
  const [stage, setStage] = useState('choose');
  const [action, setAction] = useState(null);

  const [recipient, setRecipient] = useState(null);
  const [merchant, setMerchant] = useState(null);
  const [amountInput, setAmountInput] = useState('');
  const [notes, setNotes] = useState('');
  const [methodId, setMethodId] = useState('virtual_account');

  const [errorMessage, setErrorMessage] = useState('');
  const [result, setResult] = useState(null);

  const [isPinOpen, setIsPinOpen] = useState(false);
  const [pinAttempts, setPinAttempts] = useState(0);
  const [isProcessing, setIsProcessing] = useState(false);

  // Penanda perubahan daftar penerima (mis. setelah asisten menambah penerima).
  const [recipientsVersion, setRecipientsVersion] = useState(0);

  const headingRef = useRef(null);
  const idempotencyKeyRef = useRef(null);
  // Kunci sinkron untuk mencegah PIN diproses ganda.
  const processingRef = useRef(false);

  const savedRecipients = useMemo(
    () => getSavedRecipients(userId),
    [userId, stage, recipientsVersion]
  );
  const allRecipients = useMemo(
    () => getAvailableRecipients(),
    [getAvailableRecipients, stage, recipientsVersion]
  );
  const merchants = useMemo(() => getAllMerchants(true), []);
  const selectedMethod =
    PAYMENT_METHODS.find((method) => method.id === methodId) || PAYMENT_METHODS[0];

  const amount = Number(amountInput || 0);

  // Segarkan daftar penerima ketika asisten (suara atau teks) menambah penerima
  // baru, tanpa perlu memuat ulang halaman.
  useEffect(() => {
    const handleUpdate = () => setRecipientsVersion((version) => version + 1);
    window.addEventListener('sahabatpay:recipients-updated', handleUpdate);
    return () =>
      window.removeEventListener('sahabatpay:recipients-updated', handleUpdate);
  }, []);

  // Fokus berpindah ke judul panel setiap tahap berubah, agar pembaca layar
  // langsung tahu konteks baru tanpa harus menjelajah ulang halaman.
  useEffect(() => {
    const timer = setTimeout(() => {
      headingRef.current?.focus();
    }, 120);
    return () => clearTimeout(timer);
  }, [stage, action]);

  const resetForm = useCallback(() => {
    setRecipient(null);
    setMerchant(null);
    setAmountInput('');
    setNotes('');
    setMethodId('virtual_account');
    setErrorMessage('');
    setResult(null);
    setPinAttempts(0);
    setIsProcessing(false);
    setIsPinOpen(false);
    idempotencyKeyRef.current = null;
    processingRef.current = false;
  }, []);

  const chooseAction = (nextAction) => {
    stopSpeech();
    resetForm();
    setAction(nextAction);
    setStage('form');

    const labels = {
      transfer: 'Transfer. Pilih penerima, lalu masukkan nominal.',
      topup: 'Isi saldo. Pilih nominal dan metode pembayaran.',
      qris: 'Bayar QRIS. Pilih merchant, lalu masukkan nominal.',
    };

    speakText(labels[nextAction]);
  };

  const backToChoose = () => {
    stopSpeech();
    resetForm();
    setAction(null);
    setStage('choose');
    speakText('Kembali ke pilihan transaksi. Ada Transfer, Isi Saldo, dan Bayar QRIS.');
  };

  const backToForm = () => {
    setStage('form');
    setErrorMessage('');
  };

  const handleReview = (event) => {
    if (event) event.preventDefault();
    setErrorMessage('');

    if (action === 'transfer' && !recipient) {
      const message = 'Silakan pilih penerima transfer terlebih dahulu.';
      setErrorMessage(message);
      playErrorSound();
      speakText(message);
      return;
    }

    if (action === 'qris' && !merchant) {
      const message = 'Silakan pilih merchant terlebih dahulu.';
      setErrorMessage(message);
      playErrorSound();
      speakText(message);
      return;
    }

    const validation = validateTransactionAmount(amount, {
      minAmount: 10000,
      maxAmount: 10000000,
      currentBalance: action === 'topup' ? undefined : balance,
    });

    if (!validation.isValid) {
      setErrorMessage(validation.error);
      playErrorSound();
      speakText(validation.error);
      return;
    }

    idempotencyKeyRef.current = buildIdempotencyKey(`easy_${action}`);
    setPinAttempts(0);
    processingRef.current = false;
    setStage('review');

    if (action === 'transfer') {
      speakText(
        `Tinjau transfer ${formatRupiah(amount)} kepada ${recipient.name}. Tekan Lanjutkan untuk memasukkan PIN.`
      );
    } else if (action === 'qris') {
      speakText(
        `Tinjau pembayaran ${formatRupiah(amount)} kepada ${merchant.merchantName}. Tekan Lanjutkan untuk memasukkan PIN.`
      );
    } else {
      speakText(
        `Tinjau isi saldo ${formatRupiah(amount)} melalui ${selectedMethod.name}. Tekan Lanjutkan untuk memasukkan PIN.`
      );
    }
  };

  const handleOpenPin = () => {
    if (pinAttempts >= MAX_PIN_ATTEMPTS) {
      setErrorMessage('Percobaan PIN mencapai batas. Transaksi dibatalkan demi keamanan.');
      return;
    }
    setIsPinOpen(true);
    speakText('Masukkan enam digit PIN Anda melalui keypad di layar.');
  };

  const handlePinComplete = async (enteredPin) => {
    // Kunci sinkron: mencegah keypad memproses PIN yang sama dua kali sebelum
    // state React sempat diperbarui.
    if (processingRef.current) return;
    if (!enteredPin || enteredPin.length !== 6) return;

    processingRef.current = true;
    setIsProcessing(true);
    const pinCheck = await verifyTransactionPin(enteredPin);

    if (!pinCheck?.success) {
      const nextAttempts = pinAttempts + 1;
      setPinAttempts(nextAttempts);
      setIsProcessing(false);
      processingRef.current = false;
      playErrorSound();

      const remaining = MAX_PIN_ATTEMPTS - nextAttempts;

      if (remaining <= 0) {
        // Batas percobaan habis: batalkan transaksi dan kembali ke formulir
        // dengan idempotency key baru agar percobaan berikutnya bersih.
        const message = 'PIN salah tiga kali. Transaksi dibatalkan demi keamanan.';
        setIsPinOpen(false);
        setStage('form');
        idempotencyKeyRef.current = null;
        setErrorMessage(message);
        speakText(message);
        return;
      }

      const message = `${pinCheck?.message || 'PIN salah.'} Sisa percobaan: ${remaining} kali.`;
      setErrorMessage(message);
      speakText(message);
      return;
    }

    const key = idempotencyKeyRef.current || buildIdempotencyKey(`easy_${action}`);

    try {
      let response;

      if (action === 'transfer') {
        response = await transfer(recipient, amount, notes, key);
      } else if (action === 'qris') {
        response = await payQris(merchant, amount, key);
      } else {
        response = await topUp(amount, selectedMethod.name, {
          methodId: selectedMethod.id,
          code: selectedMethod.code,
        });
      }

      setIsProcessing(false);
      setIsPinOpen(false);
      setStage('result');

      if (response?.success) {
        playSuccessSound();
        setResult({
          success: true,
          transaction: response.transaction,
          newBalance: response.newBalance,
        });
        speakText(
          `Transaksi berhasil. ${formatRupiah(amount)}. Saldo Anda sekarang ${formatRupiah(
            response.newBalance
          )}.`
        );
      } else {
        playErrorSound();
        setResult({ success: false, message: response?.error || 'Transaksi gagal diproses.' });
        speakText(response?.error || 'Transaksi gagal diproses.');
      }
    } catch (err) {
      console.warn('Easy transaction error:', err);
      setIsProcessing(false);
      setIsPinOpen(false);
      setStage('result');
      playErrorSound();
      setResult({ success: false, message: 'Terjadi kendala saat memproses transaksi.' });
      speakText('Terjadi kendala saat memproses transaksi.');
    } finally {
      processingRef.current = false;
    }
  };

  const closeResult = () => {
    stopSpeech();
    resetForm();
    setStage('choose');
    setAction(null);
    speakText('Kembali ke pilihan transaksi.');
  };

  const title = {
    choose: 'Transaksi',
    transfer: 'Transfer',
    topup: 'Isi Saldo',
    qris: 'Bayar QRIS',
  }[action || 'choose'];

  const currentAction = ACTIONS.find((item) => item.id === action);

  return (
    <section
      aria-labelledby="easy-transaction-title"
      className="rounded-3xl border-2 border-brand-forest/25 bg-white p-4 shadow-card-lg sm:p-5"
    >
      {/* Header panel + tombol kembali ke pilihan aksi */}
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2
          id="easy-transaction-title"
          ref={headingRef}
          tabIndex={-1}
          className={`font-extrabold text-brand-charcoal focus:outline-none ${
            isEasyMode ? 'text-2xl' : 'text-xl'
          }`}
        >
          {title}
        </h2>

        {stage === 'form' && (
          <button
            type="button"
            onClick={backToChoose}
            className="inline-flex min-h-[56px] items-center gap-2 rounded-2xl border-2 border-brand-border bg-white px-4 text-base font-bold text-brand-charcoal transition-default hover:border-brand-forest focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/30"
            aria-label="Kembali memilih jenis transaksi"
          >
            <ArrowLeft size={20} aria-hidden="true" />
            <span>Kembali</span>
          </button>
        )}
      </div>

      {/* ============ TAHAP 1: PILIH AKSI ============ */}
      {stage === 'choose' && (
        <div className="flex flex-col gap-3" role="group" aria-label="Pilih jenis transaksi">
          <p className="text-base font-medium text-brand-muted">
            Pilih salah satu. Formulir akan muncul di panel ini.
          </p>
          {ACTIONS.map(({ id, label, description, Icon, iconBg }) => (
            <button
              key={id}
              type="button"
              onClick={() => chooseAction(id)}
              className="flex min-h-[76px] w-full items-center gap-4 rounded-2xl border-2 border-brand-border bg-white p-4 text-left transition-default hover:border-brand-forest hover:bg-brand-forest/5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/30 active:scale-[0.99]"
              aria-label={`${label}. ${description}`}
            >
              <span
                className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-white ${iconBg}`}
                aria-hidden="true"
              >
                <Icon size={28} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xl font-extrabold text-brand-charcoal">{label}</span>
                <span className="block text-sm font-medium text-brand-muted">{description}</span>
              </span>
              <ChevronRight size={24} className="shrink-0 text-brand-muted" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {/* ============ TAHAP 2: FORMULIR ============ */}
      {stage === 'form' && action === 'transfer' && (
        <form onSubmit={handleReview} noValidate className="flex flex-col gap-4">
          <div>
            <p className="mb-2 text-base font-bold text-brand-charcoal">1. Pilih Penerima</p>
            {recipient ? (
              <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border-2 border-brand-forest bg-brand-forest/5 p-3">
                <div className="min-w-0">
                  <p className="truncate text-lg font-bold text-brand-charcoal">{recipient.name}</p>
                  <p className="font-mono text-sm text-brand-muted">
                    {maskPhoneNumber(recipient.phone)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRecipient(null)}
                  className="min-h-[48px] shrink-0 rounded-xl px-3 text-sm font-bold text-brand-forest underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-forest"
                >
                  Ganti
                </button>
              </div>
            ) : null}

            <div className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1">
              {[...savedRecipients, ...allRecipients]
                .filter(
                  (item, index, list) =>
                    list.findIndex(
                      (other) =>
                        String(other.phone).replace(/\D/g, '') ===
                        String(item.phone).replace(/\D/g, '')
                    ) === index
                )
                .map((item) => {
                  const name = item.alias || item.name;
                  const isSelected = recipient?.phone === item.phone;
                  return (
                    <button
                      key={item.phone || item.id}
                      type="button"
                      onClick={() => {
                        setRecipient({
                          name,
                          phone: item.phone,
                          isDemo: Boolean(item.isDemo),
                        });
                        setErrorMessage('');
                        playSuccessSound();
                        speakText(`Penerima ${name} dipilih.`);
                      }}
                      aria-pressed={isSelected}
                      className={`flex min-h-[64px] w-full items-center gap-3 rounded-2xl border-2 p-3 text-left transition-default focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/30 ${
                        isSelected
                          ? 'border-brand-forest bg-brand-forest/5'
                          : 'border-brand-border bg-white hover:border-brand-forest/50'
                      }`}
                    >
                      <span
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-cream text-lg font-bold text-brand-forest"
                        aria-hidden="true"
                      >
                        {name?.charAt(0)?.toUpperCase() || 'U'}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-bold text-brand-charcoal">
                          {name}
                        </span>
                        <span className="block font-mono text-xs text-brand-muted">
                          {maskPhoneNumber(item.phone)}
                          {item.isDemo ? ' • simulasi' : ''}
                        </span>
                      </span>
                      {isSelected && (
                        <CheckCircle2 size={20} className="shrink-0 text-brand-forest" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}

              {savedRecipients.length === 0 && allRecipients.length === 0 && (
                <p className="flex items-center gap-2 rounded-2xl border-2 border-dashed border-brand-border p-4 text-sm text-brand-muted">
                  <User size={18} aria-hidden="true" />
                  Belum ada penerima. Tambahkan penerima lewat asisten atau halaman Daftar Penerima.
                </p>
              )}
            </div>
          </div>

          <AmountField
            id="easy-transfer-amount"
            label="2. Nominal Transfer"
            presets={TRANSFER_PRESETS}
            value={amountInput}
            onChange={(value) => {
              setAmountInput(value);
              setErrorMessage('');
            }}
            isEasyMode={isEasyMode}
          />

          <div>
            <label
              htmlFor="easy-transfer-notes"
              className="mb-1.5 block text-base font-bold text-brand-charcoal"
            >
              3. Catatan (opsional)
            </label>
            <input
              id="easy-transfer-notes"
              type="text"
              maxLength={60}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Contoh: uang makan"
              className="min-h-[56px] w-full rounded-2xl border-2 border-brand-border px-4 text-base text-brand-charcoal focus:border-brand-forest focus:outline-none focus:ring-4 focus:ring-brand-forest/20"
            />
          </div>

          <ErrorMessage message={errorMessage} />

          <button
            type="submit"
            className="min-h-[64px] w-full rounded-2xl bg-brand-forest px-5 text-lg font-extrabold text-white transition-default hover:bg-brand-forest/90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/40"
          >
            Tinjau Transfer
          </button>
        </form>
      )}

      {stage === 'form' && action === 'topup' && (
        <form onSubmit={handleReview} noValidate className="flex flex-col gap-4">
          <AmountField
            id="easy-topup-amount"
            label="1. Nominal Isi Saldo"
            presets={TOPUP_PRESETS}
            value={amountInput}
            onChange={(value) => {
              setAmountInput(value);
              setErrorMessage('');
            }}
            isEasyMode={isEasyMode}
          />

          <div role="radiogroup" aria-label="Pilih metode pembayaran">
            <p className="mb-2 text-base font-bold text-brand-charcoal">2. Metode Pembayaran</p>
            <div className="flex flex-col gap-2">
              {PAYMENT_METHODS.map((method) => {
                const isSelected = method.id === methodId;
                return (
                  <button
                    key={method.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => {
                      setMethodId(method.id);
                      playSuccessSound();
                      speakText(`Metode ${method.name} dipilih.`);
                    }}
                    className={`flex min-h-[64px] w-full items-center gap-3 rounded-2xl border-2 p-3 text-left transition-default focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/30 ${
                      isSelected
                        ? 'border-brand-forest bg-brand-forest/5'
                        : 'border-brand-border bg-white hover:border-brand-forest/50'
                    }`}
                  >
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${
                        isSelected ? 'border-brand-forest' : 'border-brand-muted/50'
                      }`}
                      aria-hidden="true"
                    >
                      {isSelected && <span className="h-3 w-3 rounded-full bg-brand-forest" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-bold text-brand-charcoal">
                        {method.name}
                      </span>
                      <span className="block text-xs text-brand-muted">{method.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <ErrorMessage message={errorMessage} />

          <button
            type="submit"
            className="min-h-[64px] w-full rounded-2xl bg-brand-forest px-5 text-lg font-extrabold text-white transition-default hover:bg-brand-forest/90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/40"
          >
            Tinjau Isi Saldo
          </button>
        </form>
      )}

      {stage === 'form' && action === 'qris' && (
        <form onSubmit={handleReview} noValidate className="flex flex-col gap-4">
          <div>
            <p className="mb-2 text-base font-bold text-brand-charcoal">1. Pilih Merchant</p>
            <div className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1">
              {merchants.map((item) => {
                const isSelected = merchant?.merchantId === item.merchantId;
                return (
                  <button
                    key={item.merchantId}
                    type="button"
                    onClick={() => {
                      setMerchant(item);
                      setErrorMessage('');
                      playSuccessSound();
                      speakText(`Merchant ${item.merchantName} dipilih.`);
                    }}
                    aria-pressed={isSelected}
                    className={`flex min-h-[64px] w-full items-center gap-3 rounded-2xl border-2 p-3 text-left transition-default focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/30 ${
                      isSelected
                        ? 'border-brand-forest bg-brand-forest/5'
                        : 'border-brand-border bg-white hover:border-brand-forest/50'
                    }`}
                  >
                    <span
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700"
                      aria-hidden="true"
                    >
                      <QrCode size={22} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-bold text-brand-charcoal">
                        {item.merchantName}
                      </span>
                      <span className="block text-xs text-brand-muted">{item.category}</span>
                    </span>
                    {isSelected && (
                      <CheckCircle2 size={20} className="shrink-0 text-brand-forest" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <AmountField
            id="easy-qris-amount"
            label="2. Nominal Pembayaran"
            presets={TRANSFER_PRESETS}
            value={amountInput}
            onChange={(value) => {
              setAmountInput(value);
              setErrorMessage('');
            }}
            isEasyMode={isEasyMode}
          />

          <ErrorMessage message={errorMessage} />

          <button
            type="submit"
            className="min-h-[64px] w-full rounded-2xl bg-brand-forest px-5 text-lg font-extrabold text-white transition-default hover:bg-brand-forest/90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/40"
          >
            Tinjau Pembayaran
          </button>
        </form>
      )}

      {/* ============ TAHAP 3: TINJAU ============ */}
      {stage === 'review' && (
        <div className="flex flex-col gap-4">
          <div className="rounded-2xl border-2 border-brand-border bg-brand-cream/40 p-4">
            <p className="text-sm font-bold uppercase tracking-wider text-brand-muted">
              {currentAction?.label}
            </p>

            {action === 'transfer' && (
              <Row label="Penerima" value={recipient?.name || '-'} />
            )}
            {action === 'qris' && (
              <Row label="Merchant" value={merchant?.merchantName || '-'} />
            )}
            {action === 'topup' && <Row label="Metode" value={selectedMethod.name} />}

            <Row label="Nominal" value={formatRupiah(amount)} strong />
            <Row label="Biaya Admin" value="Gratis" />
            {action !== 'topup' && (
              <Row label="Sisa Saldo Setelah Transaksi" value={formatRupiah(balance - amount)} />
            )}
            {notes && action === 'transfer' && <Row label="Catatan" value={notes} />}
          </div>

          <p className="text-base font-medium text-brand-charcoal">
            Periksa kembali data di atas. Tekan Lanjutkan untuk memasukkan PIN rahasia pada keypad.
          </p>

          <ErrorMessage message={errorMessage} />

          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={backToForm}
              className="min-h-[64px] flex-1 rounded-2xl border-2 border-brand-border bg-white px-5 text-lg font-bold text-brand-charcoal transition-default hover:border-brand-forest focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/30"
            >
              Ubah Data
            </button>
            <button
              type="button"
              onClick={handleOpenPin}
              className="inline-flex min-h-[64px] flex-1 items-center justify-center gap-2 rounded-2xl bg-brand-forest px-5 text-lg font-extrabold text-white transition-default hover:bg-brand-forest/90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/40"
            >
              <Lock size={20} aria-hidden="true" />
              Lanjutkan
            </button>
          </div>
        </div>
      )}

      {/* ============ TAHAP 4: HASIL ============ */}
      {stage === 'result' && result && (
        <div className="flex flex-col gap-4 text-center" role="status" aria-live="polite">
          <div
            className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ${
              result.success
                ? 'bg-brand-emerald/15 text-brand-emerald'
                : 'bg-brand-coral/15 text-brand-coral'
            }`}
            aria-hidden="true"
          >
            {result.success ? <CheckCircle2 size={36} /> : <AlertCircle size={36} />}
          </div>

          <div>
            <p className="text-xl font-extrabold text-brand-charcoal">
              {result.success ? 'Transaksi Berhasil' : 'Transaksi Gagal'}
            </p>
            {result.success ? (
              <p className="mt-1 text-lg font-bold text-brand-forest">
                {formatRupiah(amount)}
              </p>
            ) : (
              <p className="mt-1 text-sm text-brand-coral">{result.message}</p>
            )}
          </div>

          {result.success && (
            <div className="rounded-2xl border-2 border-brand-border bg-brand-cream/40 p-4 text-left">
              <Row label="Nomor Transaksi" value={result.transaction?.id || '-'} />
              <Row label="Waktu" value={formatTanggal(result.transaction?.createdAt)} />
              <Row label="Sisa Saldo" value={formatRupiah(result.newBalance)} strong />
            </div>
          )}

          <button
            type="button"
            onClick={closeResult}
            className="min-h-[64px] w-full rounded-2xl bg-brand-forest px-5 text-lg font-extrabold text-white transition-default hover:bg-brand-forest/90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/40"
          >
            Selesai
          </button>
        </div>
      )}

      {/* ============ PIN ============ */}
      <Modal
        isOpen={isPinOpen}
        onClose={() => {
          if (isProcessing) return;
          setIsPinOpen(false);
          setErrorMessage('Input PIN dibatalkan. Transaksi tidak diproses.');
          speakText('Input PIN dibatalkan. Transaksi tidak diproses.');
        }}
        title="Otorisasi PIN Transaksi"
        showDefaultFooter={false}
      >
        <div className="flex flex-col gap-3">
          <p className="text-center text-base font-semibold text-brand-charcoal">
            {action === 'transfer'
              ? `Transfer ${formatRupiah(amount)} ke ${recipient?.name || '-'}`
              : action === 'qris'
              ? `QRIS ${formatRupiah(amount)} ke ${merchant?.merchantName || '-'}`
              : `Isi saldo ${formatRupiah(amount)}`}
          </p>

          <div className="flex items-center justify-center gap-2 text-xs font-semibold text-brand-coral">
            <Lock size={16} aria-hidden="true" />
            <span>PIN hanya dimasukkan melalui keypad layar</span>
          </div>

          <AccessiblePinInput
            key={`easy-pin-${pinAttempts}`}
            pinLength={6}
            disabled={isProcessing || pinAttempts >= MAX_PIN_ATTEMPTS}
            onComplete={handlePinComplete}
          />

          {pinAttempts > 0 && (
            <p className="text-center text-sm font-bold text-brand-coral" role="alert">
              PIN salah. Percobaan tersisa: {Math.max(0, MAX_PIN_ATTEMPTS - pinAttempts)} kali
            </p>
          )}

          <button
            type="button"
            onClick={() => {
              setIsPinOpen(false);
              setErrorMessage('Transaksi dibatalkan.');
            }}
            className="min-h-[56px] w-full rounded-2xl border-2 border-brand-border bg-white text-base font-bold text-brand-charcoal focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/30"
          >
            Batalkan Transaksi
          </button>
        </div>
      </Modal>
    </section>
  );
}

/* ============================ Sub-komponen ============================ */

function Row({ label, value, strong = false }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-brand-border/60 py-1.5 last:border-0">
      <span className="text-sm font-medium text-brand-muted">{label}</span>
      <span
        className={`text-right tabular-nums ${
          strong ? 'text-base font-extrabold text-brand-forest' : 'text-sm font-bold text-brand-charcoal'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function ErrorMessage({ message }) {
  if (!message) return null;
  return (
    <div className="sp-alert-error flex items-start gap-2 text-sm" role="alert" aria-live="assertive">
      <AlertCircle size={18} className="mt-0.5 shrink-0 text-brand-coral" aria-hidden="true" />
      <p className="flex-1">{message}</p>
    </div>
  );
}

function AmountField({ id, label, presets, value, onChange, isEasyMode }) {
  const numericValue = Number(value || 0);

  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-base font-bold text-brand-charcoal">
        {label}
      </label>

      <div className="mb-3 grid grid-cols-2 gap-2" role="group" aria-label="Pilihan nominal cepat">
        {presets.map((preset) => {
          const isSelected = numericValue === preset;
          return (
            <button
              key={preset}
              type="button"
              onClick={() => onChange(String(preset))}
              aria-pressed={isSelected}
              className={`min-h-[64px] rounded-2xl border-2 px-3 text-base font-bold tabular-nums transition-default focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-forest/30 ${
                isSelected
                  ? 'border-brand-forest bg-brand-forest text-white'
                  : 'border-brand-border bg-white text-brand-charcoal hover:border-brand-forest/50'
              }`}
            >
              {formatRupiah(preset)}
            </button>
          );
        })}
      </div>

      <div className="relative">
        <span
          className="absolute left-4 top-1/2 -translate-y-1/2 text-lg font-bold text-brand-muted"
          aria-hidden="true"
        >
          Rp
        </span>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          value={value ? Number(value).toLocaleString('id-ID') : ''}
          onChange={(event) => onChange(event.target.value.replace(/\D/g, ''))}
          placeholder="Minimal 10.000"
          className="min-h-[64px] w-full rounded-2xl border-2 border-brand-border bg-white pl-12 pr-4 text-xl font-bold tabular-nums text-brand-charcoal focus:border-brand-forest focus:outline-none focus:ring-4 focus:ring-brand-forest/20"
          aria-describedby={`${id}-hint`}
        />
      </div>
      <p id={`${id}-hint`} className="mt-1.5 text-sm font-medium text-brand-muted">
        Batas transaksi Rp 10.000 sampai Rp 10.000.000.
      </p>

      {isEasyMode && (
        <div className="mt-3">
          <GiantKeypad value={value} onChange={onChange} />
        </div>
      )}
    </div>
  );
}
