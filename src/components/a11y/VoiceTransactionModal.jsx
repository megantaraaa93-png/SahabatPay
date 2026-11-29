import {
  X,
  CheckCircle2,
  AlertCircle,
  Lock,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { useVoiceTransaction, TRANSACTION_STEPS } from '../../context/VoiceTransactionContext';
import { useA11y } from '../../context/A11yContext';
import Modal from '../common/Modal';
import Button from '../common/Button';
import AccessiblePinInput from './AccessiblePinInput';
import { formatRupiah } from '../../utils/formatCurrency';

/**
 * Panel status transaksi Audio Assistant + modal otorisasi PIN.
 *
 * Panel ini dipakai bersama oleh input suara dan input teks karena keduanya
 * memakai VoiceTransactionContext yang sama.
 */
export default function VoiceTransactionModal({ variant = 'floating' }) {
  const {
    txState,
    isPinModalOpen,
    pinAttempts,
    maxPinAttempts = 3,
    handlePinSubmit,
    resetTransaction,
    setIsPinModalOpen,
  } = useVoiceTransaction();
  const { isEasyMode, isAudioMode } = useA11y();

  const isInline = variant === 'inline';

  // Jika tidak ada transaksi aktif dan PIN modal tidak terbuka, jangan render apapun
  const hasActiveTransaction =
    txState.step !== TRANSACTION_STEPS.IDLE && txState.step !== null;

  if (!hasActiveTransaction && !isPinModalOpen) {
    return null;
  }

  // Di Mode Audio panel dirender inline di dalam antarmuka (lihat
  // AudioModeInterface) agar tidak menutupi kotak teks dan tombol mikrofon.
  // Salinan global milik App dilewati supaya tidak muncul dua kali.
  const shouldRenderCard =
    hasActiveTransaction && !isPinModalOpen && (isInline || !isAudioMode);

  // Salinan inline tidak merender modal PIN: modal PIN tunggal disediakan
  // salinan global di App agar hanya ada satu dialog dan satu keypad.
  if (isInline && isPinModalOpen) {
    return null;
  }

  const isTransfer = txState.type === 'TRANSFER';
  const isTopUp = txState.type === 'TOP_UP';
  const isQris = txState.type === 'QRIS';

  const targetLabel = isTransfer
    ? txState.recipient?.name || txState.recipient?.alias
    : isQris
    ? txState.merchant?.merchantName
    : null;

  return (
    <>
      {/* 1. Panel Status Transaksi (Review, Konfirmasi, Sukses, Gagal) */}
      {shouldRenderCard && (
        <div
          role="region"
          aria-live="polite"
          aria-label="Panel Status Transaksi Asisten"
          // Dapat difokuskan agar pembaca layar langsung membacakan hasil
          // transaksi setelah keypad PIN ditutup.
          tabIndex={-1}
          className={
            isInline
              ? 'w-full focus:outline-none'
              : 'fixed inset-x-4 bottom-24 z-[120] mx-auto max-w-md animate-in slide-in-from-bottom duration-300 md:bottom-8'
          }
        >
          <div
            className={`relative overflow-hidden rounded-2xl border-2 border-brand-emerald bg-white shadow-2xl dark:border-brand-emerald dark:bg-stone-900 ${
              isInline ? 'p-2' : 'p-5'
            }`}
          >
            {/* Header */}
            <div
              className={`flex items-center justify-between border-b border-stone-200 dark:border-stone-800 ${
                isInline ? 'pb-1.5' : 'pb-3'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="flex h-3 w-3 rounded-full bg-brand-emerald animate-ping" aria-hidden="true" />
                <span
                  className={`font-bold uppercase tracking-wider text-brand-emerald ${
                    isInline ? 'text-[10px]' : 'text-xs'
                  }`}
                >
                  Transaksi Asisten SahabatPay
                </span>
              </div>
              <button
                type="button"
                onClick={() => resetTransaction('Transaksi dibatalkan.')}
                className="rounded-full p-2 text-stone-500 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-stone-800"
                aria-label="Batalkan transaksi"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Konten Berdasarkan Tahapan */}
            <div className={isInline ? 'py-1.5' : 'py-4'}>
              {/* SELECTING_RECIPIENT */}
              {txState.step === TRANSACTION_STEPS.SELECTING_RECIPIENT && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-stone-800 dark:text-stone-200">
                    Menunggu Nama Penerima...
                  </p>
                  <p className="text-xs text-stone-600 dark:text-stone-400">
                    Sebutkan atau ketik nama penerima dari kontak Anda.
                  </p>
                  {txState.candidates.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {txState.candidates.map((c, i) => (
                        <span
                          key={i}
                          className="rounded-lg bg-stone-100 px-2 py-1 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300"
                        >
                          {c.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SELECTING_MERCHANT */}
              {txState.step === TRANSACTION_STEPS.SELECTING_MERCHANT && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-stone-800 dark:text-stone-200">
                    Menunggu Nama Merchant...
                  </p>
                  <p className="text-xs text-stone-600 dark:text-stone-400">
                    Sebutkan atau ketik nama merchant demo, misalnya Sumeleh Coffee.
                  </p>
                  {txState.error && (
                    <p className="text-xs font-medium text-brand-coral">{txState.error}</p>
                  )}
                  {txState.candidates.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {txState.candidates.map((c, i) => (
                        <span
                          key={i}
                          className="rounded-lg bg-stone-100 px-2 py-1 text-xs font-medium text-stone-700 dark:bg-stone-800 dark:text-stone-300"
                        >
                          {c.merchantName || c.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ENTERING_AMOUNT */}
              {txState.step === TRANSACTION_STEPS.ENTERING_AMOUNT && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-stone-800 dark:text-stone-200">
                    {isTransfer && txState.recipient
                      ? `Kirim ke: ${txState.recipient.name}`
                      : isQris && txState.merchant
                      ? `Bayar ke: ${txState.merchant.merchantName}`
                      : 'Isi Saldo'}
                  </p>
                  <p className="text-xs text-stone-600 dark:text-stone-400">
                    Sebutkan atau ketik nominal, contoh: "50 ribu rupiah".
                  </p>
                </div>
              )}

              {/* AWAITING_CONFIRMATION */}
              {txState.step === TRANSACTION_STEPS.AWAITING_CONFIRMATION && (
                <div className={isInline ? 'space-y-1.5' : 'space-y-3'}>
                  <div
                    className={`rounded-xl bg-stone-50 dark:bg-stone-800/60 ${
                      isInline ? 'p-2' : 'p-3'
                    }`}
                  >
                    <div className="flex justify-between gap-3 text-xs text-stone-600 dark:text-stone-400">
                      <span>Jenis Transaksi</span>
                      <span className="font-semibold text-stone-800 dark:text-stone-200 text-right">
                        {isTransfer
                          ? 'Transfer Antar Pengguna'
                          : isQris
                          ? 'Pembayaran QRIS'
                          : 'Isi Saldo (Top Up)'}
                      </span>
                    </div>

                    {(isTransfer || isQris) && targetLabel && (
                      <div className="mt-1 flex justify-between gap-3 text-xs text-stone-600 dark:text-stone-400">
                        <span>{isQris ? 'Merchant' : 'Penerima'}</span>
                        <span className="font-semibold text-stone-800 dark:text-stone-200 text-right">
                          {targetLabel}
                          {isTransfer && txState.recipient?.phone
                            ? ` (${txState.recipient.phone})`
                            : ''}
                        </span>
                      </div>
                    )}

                    <div className="mt-1 flex justify-between gap-3 text-xs text-stone-600 dark:text-stone-400">
                      <span>Nominal</span>
                      <span className="text-sm font-bold text-brand-forest dark:text-brand-emerald">
                        {formatRupiah(txState.amount)}
                      </span>
                    </div>

                    {isTopUp && txState.paymentMethod && (
                      <div className="mt-1 flex justify-between gap-3 text-xs text-stone-600 dark:text-stone-400">
                        <span>Metode</span>
                        <span className="font-semibold text-stone-800 dark:text-stone-200 text-right">
                          {txState.paymentMethod.name}
                        </span>
                      </div>
                    )}
                  </div>
                  <p
                    className={`text-center font-medium text-stone-600 dark:text-stone-300 ${
                      isInline ? 'text-[10px]' : 'text-xs'
                    }`}
                  >
                    Katakan atau ketik <strong className="text-brand-emerald">"Lanjut"</strong> atau{' '}
                    <strong className="text-brand-emerald">"Setuju"</strong> untuk melanjutkan.
                  </p>
                </div>
              )}

              {/* PROCESSING */}
              {txState.step === TRANSACTION_STEPS.PROCESSING && (
                <div className="flex flex-col items-center justify-center py-2 space-y-2">
                  <Loader2 className="h-8 w-8 animate-spin text-brand-emerald" aria-hidden="true" />
                  <p className="text-sm font-semibold text-stone-800 dark:text-stone-200">
                    Memproses transaksi aman...
                  </p>
                </div>
              )}

              {/* SUCCESS */}
              {txState.step === TRANSACTION_STEPS.SUCCESS && (
                <div
                  className={`flex items-center justify-center text-center ${
                    isInline ? 'gap-2 text-left' : 'flex-col py-2 space-y-2'
                  }`}
                >
                  <CheckCircle2
                    className={`shrink-0 text-brand-emerald ${isInline ? 'h-6 w-6' : 'h-10 w-10'}`}
                    aria-hidden="true"
                  />
                  <div className={isInline ? 'min-w-0 flex-1' : ''}>
                    <p
                      className={`font-bold text-stone-900 dark:text-stone-100 ${
                        isInline ? 'text-[11px] leading-tight' : 'text-sm'
                      }`}
                    >
                      Transaksi Berhasil!
                    </p>
                    <p
                      className={`text-stone-600 dark:text-stone-400 ${
                        isInline ? 'text-[10px] leading-tight' : 'text-xs'
                      }`}
                    >
                      {isTransfer
                        ? `Berhasil transfer ${formatRupiah(txState.amount)} ke ${txState.recipient?.name}.`
                        : isQris
                        ? `Berhasil membayar ${formatRupiah(txState.amount)} ke ${txState.merchant?.merchantName}.`
                        : `Berhasil isi saldo ${formatRupiah(txState.amount)}.`}
                    </p>
                  </div>
                  <Button
                    variant="primary"
                    size={isEasyMode ? 'lg' : 'sm'}
                    className={isInline ? 'shrink-0' : 'mt-2'}
                    onClick={() => resetTransaction()}
                  >
                    Selesai
                  </Button>
                </div>
              )}

              {/* FAILED */}
              {txState.step === TRANSACTION_STEPS.FAILED && (
                <div
                  className={`flex items-center justify-center text-center ${
                    isInline ? 'gap-2 text-left' : 'flex-col py-2 space-y-2'
                  }`}
                >
                  <AlertCircle
                    className={`shrink-0 text-brand-coral ${isInline ? 'h-6 w-6' : 'h-10 w-10'}`}
                    aria-hidden="true"
                  />
                  <div className={isInline ? 'min-w-0 flex-1' : ''}>
                    <p
                      className={`font-bold text-stone-900 dark:text-stone-100 ${
                        isInline ? 'text-[11px] leading-tight' : 'text-sm'
                      }`}
                    >
                      Transaksi Tidak Dapat Diproses
                    </p>
                    <p className={`text-brand-coral ${isInline ? 'text-[10px] leading-tight' : 'text-xs'}`}>
                      {txState.error || 'Terjadi kesalahan sistem.'}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size={isEasyMode ? 'lg' : 'sm'}
                    className={isInline ? 'shrink-0' : 'mt-2'}
                    onClick={() => resetTransaction()}
                  >
                    Tutup
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. Modal Otorisasi PIN Aman (Hanya Keypad Layar, Tanpa Suara/Teks) */}
      <Modal
        isOpen={isPinModalOpen}
        onClose={() => {
          setIsPinModalOpen(false);
          resetTransaction('Input PIN dibatalkan. Transaksi tidak diproses.');
        }}
        title="Otorisasi PIN Transaksi"
        zClassName="z-[130]"
        compact={isAudioMode}
      >
        <div className={isAudioMode ? 'space-y-1.5' : 'space-y-4'}>
          {isAudioMode ? (
            /* Ringkasan satu baris: pada layar pendek, keypad harus tetap
               terlihat penuh tanpa menggulir. */
            <p className="text-center text-[11px] font-semibold text-brand-charcoal">
              {isTransfer
                ? `Transfer ${formatRupiah(txState.amount)} ke ${txState.recipient?.name || '-'}`
                : isQris
                ? `QRIS ${formatRupiah(txState.amount)} ke ${txState.merchant?.merchantName || '-'}`
                : `Isi saldo ${formatRupiah(txState.amount)}`}
            </p>
          ) : (
            <div className="rounded-xl bg-stone-50 p-3 text-center dark:bg-stone-800">
              <p className="text-xs text-stone-600 dark:text-stone-400">
                {isTransfer
                  ? `Transfer ke ${txState.recipient?.name || '-'}`
                  : isQris
                  ? `Pembayaran QRIS ke ${txState.merchant?.merchantName || '-'}`
                  : 'Isi saldo'}
              </p>
              <p className="text-lg font-bold text-brand-forest dark:text-brand-emerald">
                {formatRupiah(txState.amount)}
              </p>
            </div>
          )}

          {!isAudioMode && (
            <div className="flex items-center justify-center gap-2 text-xs font-semibold text-brand-coral">
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>PIN dimasukkan secara rahasia via keypad layar</span>
            </div>
          )}

          {/* key berubah setiap percobaan agar digit PIN lama dibersihkan */}
          <AccessiblePinInput
            key={`pin-attempt-${pinAttempts}`}
            pinLength={6}
            disabled={pinAttempts >= maxPinAttempts}
            onComplete={(pin) => {
              handlePinSubmit(pin);
            }}
          />

          {pinAttempts > 0 && (
            <p className="text-center text-xs font-semibold text-brand-coral" role="alert">
              PIN salah. Percobaan tersisa: {Math.max(0, maxPinAttempts - pinAttempts)} kali
            </p>
          )}

          {!isAudioMode && (
            <div className="flex items-center gap-2 rounded-xl bg-brand-cream/70 px-3 py-2 text-[11px] text-brand-charcoal">
              <ShieldCheck size={14} className="shrink-0 text-brand-emerald" aria-hidden="true" />
              <p>
                Asisten tidak pernah menerima PIN melalui suara atau teks. Hanya keypad ini yang
                dapat mengotorisasi transaksi.
              </p>
            </div>
          )}

          <div className={isAudioMode ? 'flex justify-center' : 'flex justify-end'}>
            <Button
              variant="outline"
              size={isEasyMode ? 'lg' : 'sm'}
              onClick={() => {
                setIsPinModalOpen(false);
                resetTransaction('Transaksi dibatalkan.');
              }}
            >
              Batalkan Transaksi
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
