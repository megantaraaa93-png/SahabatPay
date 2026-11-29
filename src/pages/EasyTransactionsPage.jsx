import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useA11y } from '../context/A11yContext';
import { useWallet } from '../context/WalletContext';
import { useAudioGuidance } from '../hooks/useAudioGuidance';
import AudioGuideBar from '../components/a11y/AudioGuideBar';
import EasyTransactionPanel from '../components/easy/EasyTransactionPanel';
import { formatRupiah } from '../utils/formatCurrency';

/**
 * Halaman Panel Transaksi (Easy Mode).
 *
 * Semua aksi transaksi disatukan dalam satu panel: Transfer, Isi Saldo, dan
 * QRIS. Formulir muncul di panel yang sama, bukan tiga jendela terpisah.
 */
export default function EasyTransactionsPage() {
  const navigate = useNavigate();
  const { isEasyMode } = useA11y();
  const { balance } = useWallet();
  const { isPlaying, speakText, stopSpeech } = useAudioGuidance();

  const guideText = `Panel Transaksi SahabatPay. Saldo Anda saat ini ${formatRupiah(
    balance
  )}. Tersedia tiga tombol besar: Transfer, Isi Saldo, dan Bayar QRIS. Pilih salah satu, isi formulir pada panel yang sama, lalu konfirmasi dengan PIN.`;

  return (
    <div className="flex flex-col gap-4 pb-28 md:pb-32">
      <AudioGuideBar
        instructionText={guideText}
        isPlaying={isPlaying}
        onPlay={speakText}
        onStop={stopSpeech}
      />

      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => {
            stopSpeech();
            navigate('/dashboard');
          }}
          className={`inline-flex items-center gap-2 rounded-xl border border-brand-border bg-white font-semibold text-brand-charcoal shadow-card transition-default hover:text-brand-forest focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-forest ${
            isEasyMode ? 'min-h-[64px] px-5 text-base' : 'min-h-[44px] px-3.5 text-sm'
          }`}
          aria-label="Kembali ke Beranda"
        >
          <ArrowLeft size={18} aria-hidden="true" />
          <span>Beranda</span>
        </button>

        <p className={`font-bold text-brand-charcoal ${isEasyMode ? 'text-lg' : 'text-sm'}`}>
          Saldo: {formatRupiah(balance)}
        </p>
      </div>

      <EasyTransactionPanel />
    </div>
  );
}
