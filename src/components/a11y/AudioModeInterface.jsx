
import { useCallback, useEffect, useRef, useState } from 'react';
import { Hand, Mic, MicOff, ArrowLeft, LogOut, Send, Lock, Volume2, VolumeX } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useVoiceCommand } from '../../hooks/useVoiceCommand';
import { useAudioGuidance } from '../../hooks/useAudioGuidance';
import { useAssistantConversation } from '../../hooks/useAssistantConversation';
import { useA11y } from '../../context/A11yContext';
import { useAuth } from '../../context/AuthContext';
import { useWallet } from '../../context/WalletContext';
import { useVoiceTransaction, TRANSACTION_STEPS } from '../../context/VoiceTransactionContext';
import VoiceTransactionModal from './VoiceTransactionModal';
import { formatRupiah } from '../../utils/formatCurrency';

const PAGE_LABELS = {
  '/': 'Halaman pemilihan mode',
  '/login': 'Halaman masuk',
  '/register': 'Halaman pendaftaran',
  '/verification': 'Halaman verifikasi',
  '/setup-pin': 'Halaman pengaturan PIN',
  '/dashboard': 'Beranda SahabatPay',
  '/top-up': 'Halaman isi saldo',
  '/transfer': 'Halaman transfer',
  '/qris': 'Halaman QRIS',
  '/history': 'Riwayat transaksi',
  '/profile': 'Profil pengguna',
  '/settings/accessibility': 'Pengaturan aksesibilitas',
  '/settings/account': 'Pengaturan akun',
  '/recipients': 'Daftar penerima',
  '/sandbox': 'Mode Latihan Sandbox',
  '/about': 'Tentang SahabatPay',
};

export default function AudioModeInterface() {
  const navigate = useNavigate();

  const {
    isSupported,
    isListening,
    isProcessingCommand,
    transcript,
    errorMessage,
    startListening,
    stopListening,
    submitTextCommand,
    currentPath,
  } = useVoiceCommand();

  const {
    speakText,
    stopSpeech,
    isPlaying,
    isMuted,
    toggleMute,
    playErrorSound,
  } = useAudioGuidance();

  const { isAudioMode, setMode } = useA11y();
  const { user, isAuthenticated } = useAuth();
  const { balance } = useWallet();
  const { isPinModalOpen, txState, resetTransaction } = useVoiceTransaction();
  const { messages, clearMessages } = useAssistantConversation();

  const [status, setStatus] = useState('ready');
  const [isPinActive, setIsPinActive] = useState(false);
  const [draft, setDraft] = useState('');
  const [announcement, setAnnouncement] = useState(
    'Mode audio aktif. Tekan dan tahan tombol Bicara, atau ketik perintah di kotak teks.'
  );

  const friendTimerRef = useRef(null);
  const exitTimerRef = useRef(null);
  const friendHoldRef = useRef(false);
  const micSessionRef = useRef(false);
  const processingTimerRef = useRef(null);
  const friendTapTimerRef = useRef(null);
  const friendBackTimerRef = useRef(null);
  const friendTapCountRef = useRef(0);
  const friendLongPressRef = useRef(false);

  const inputRef = useRef(null);
  const logRef = useRef(null);
  const hasFocusedInputRef = useRef(false);
  const pinWasOpenRef = useRef(false);
  const txPanelWasVisibleRef = useRef(false);

  const pageLabel = PAGE_LABELS[currentPath] || 'Halaman SahabatPay';

  // Input teks dikunci selama PIN aktif: PIN tidak boleh masuk lewat textbox.
  const isInputLocked = isPinActive || isPinModalOpen;

  // Panel transaksi mengambil alih area percakapan selama transaksi berjalan
  // (kecuali saat modal PIN terbuka, karena fokus harus pada keypad).
  const isTxPanelVisible =
    !isPinModalOpen &&
    Boolean(txState?.step) &&
    txState.step !== TRANSACTION_STEPS.IDLE;

  // Pesan asisten terakhir, ditampilkan ringkas di atas panel transaksi.
  const latestAssistantMessage = [...messages]
    .reverse()
    .find((message) => message.role === 'assistant');

  // Waktu perubahan status transaksi terakhir. Pesan asisten yang lebih baru
  // dari ini adalah jawaban untuk perintah informatif (mis. "cek saldo") dan
  // perlu tetap terlihat di atas panel transaksi.
  const lastTxChangeRef = useRef(0);
  useEffect(() => {
    lastTxChangeRef.current = Date.now();
  }, [txState?.step, txState?.amount, txState?.recipient, txState?.merchant]);

  // Pengumuman ketika memasuki Audio Mode atau berpindah halaman
  useEffect(() => {
    if (!isAudioMode) return;

    const message = `Anda berada di ${pageLabel}. Tekan dan tahan tombol Bicara, atau ketik perintah pada kotak teks di bawah.`;

    setStatus('ready');
    setAnnouncement(message);
    speakText(message);
  }, [isAudioMode, currentPath]);

  // Fokus awal ke kotak teks sekali saat masuk Audio Mode, agar pengguna yang
  // tidak dapat berbicara bisa langsung mengetik.
  useEffect(() => {
    if (!isAudioMode || hasFocusedInputRef.current) return;
    hasFocusedInputRef.current = true;

    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 600);

    return () => clearTimeout(timer);
  }, [isAudioMode]);

  // Setelah keypad PIN ditutup, fokus dipindahkan ke tempat yang logis:
  // panel hasil transaksi bila ada, atau kembali ke kotak teks.
  useEffect(() => {
    const wasOpen = pinWasOpenRef.current;
    pinWasOpenRef.current = isPinModalOpen;

    if (!isAudioMode || !wasOpen || isPinModalOpen) return;

    const timer = setTimeout(() => {
      const panel = document.querySelector('[aria-label="Panel Status Transaksi Asisten"]');
      if (panel) {
        panel.focus();
      } else {
        inputRef.current?.focus();
      }
    }, 120);

    return () => clearTimeout(timer);
  }, [isAudioMode, isPinModalOpen]);

  // Saat panel transaksi ditutup (mis. tombol "Selesai"), fokus dikembalikan ke
  // kotak teks agar pengguna keyboard/pembaca layar tidak jatuh ke <body>.
  useEffect(() => {
    const wasVisible = txPanelWasVisibleRef.current;
    txPanelWasVisibleRef.current = isTxPanelVisible;

    if (!isAudioMode || !wasVisible || isTxPanelVisible) return;

    const timer = setTimeout(() => {
      if (document.querySelector('[role="dialog"]')) return;
      inputRef.current?.focus();
    }, 120);

    return () => clearTimeout(timer);
  }, [isAudioMode, isTxPanelVisible]);

  // Sinkronisasi status mikrofon
  useEffect(() => {
    if (isListening) {
      setStatus('listening');
    }
  }, [isListening]);

  // Status pemrosesan perintah
  useEffect(() => {
    if (!transcript) return;

    setStatus('processing');
    setAnnouncement(`Perintah Anda: ${transcript}`);

    if (processingTimerRef.current) {
      clearTimeout(processingTimerRef.current);
    }

    processingTimerRef.current = setTimeout(() => {
      if (!isListening && !isPlaying) {
        setStatus('ready');
      }
    }, 3500);

    return () => {
      if (processingTimerRef.current) {
        clearTimeout(processingTimerRef.current);
      }
    };
  }, [transcript]);

  // Status suara respons
  useEffect(() => {
    if (isPlaying) {
      setStatus('response');
    } else if (!isListening && status === 'response') {
      setStatus('ready');
    }
  }, [isPlaying, isListening]);

  // Setelah pemrosesan selesai dan asisten tidak lagi berbicara, kembalikan
  // status ke SIAP agar indikator tidak tertinggal di "MEMPROSES".
  useEffect(() => {
    if (isProcessingCommand || status !== 'processing') return undefined;

    const timer = setTimeout(() => {
      if (!isListening && !isPlaying) setStatus('ready');
    }, 600);

    return () => clearTimeout(timer);
  }, [isProcessingCommand, status, isListening, isPlaying]);

  // Penanganan error
  useEffect(() => {
    if (!errorMessage) return;

    setStatus('error');
    setAnnouncement(errorMessage);
    playErrorSound();
  }, [errorMessage]);

  // Status bar mengikuti hasil transaksi: setelah sukses/gagal, pesan
  // "Input PIN ditutup" tidak boleh tertinggal di layar.
  useEffect(() => {
    if (isPinModalOpen) return;

    if (txState?.step === TRANSACTION_STEPS.SUCCESS) {
      setStatus('ready');
      setAnnouncement('Transaksi berhasil. Tekan Selesai untuk kembali ke percakapan.');
    } else if (txState?.step === TRANSACTION_STEPS.FAILED) {
      setStatus('error');
      setAnnouncement(txState.error || 'Transaksi tidak dapat diproses.');
    } else if (!txState?.step || txState.step === TRANSACTION_STEPS.IDLE) {
      // Panel ditutup: kembalikan status ke panduan halaman, bukan pesan
      // transaksi yang sudah selesai.
      setStatus('ready');
      setAnnouncement(
        `Anda berada di ${pageLabel}. Tekan dan tahan tombol Bicara, atau ketik perintah pada kotak teks di bawah.`
      );
    }
  }, [isPinModalOpen, txState?.step, txState?.error, pageLabel]);

  // Gulir percakapan ke pesan terbaru
  useEffect(() => {
    if (!logRef.current) return;
    logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [messages]);

  // Percakapan kembali tampil setelah panel transaksi ditutup: gulir ke bawah
  // agar pesan terbaru (hasil transaksi) terlihat.
  useEffect(() => {
    if (isTxPanelVisible) return;

    const timer = setTimeout(() => {
      if (!logRef.current) return;
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }, 80);

    return () => clearTimeout(timer);
  }, [isTxPanelVisible]);

  // Bersihkan seluruh timer ketika komponen dilepas
  useEffect(() => {
    return () => {
      if (friendTimerRef.current) {
        clearTimeout(friendTimerRef.current);
      }

      if (exitTimerRef.current) {
        clearTimeout(exitTimerRef.current);
      }

      if (processingTimerRef.current) {
        clearTimeout(processingTimerRef.current);
      }
      if (friendTapTimerRef.current) clearTimeout(friendTapTimerRef.current);
      if (friendBackTimerRef.current) clearTimeout(friendBackTimerRef.current);
    };
  }, []);

  // Menghentikan seluruh suara
  const stopAllAudio = useCallback(() => {
    stopSpeech();

    setStatus('ready');
    setAnnouncement('Suara telah dihentikan.');
  }, [stopSpeech]);

  // Kembali ke halaman pemilihan mode
  const exitAudioMode = useCallback(() => {
    stopSpeech();
    stopListening();

    micSessionRef.current = false;

    // Riwayat percakapan tidak dibawa keluar Audio Mode agar tidak tersimpan
    // informasi finansial setelah sesi berakhir.
    clearMessages();

    // Sisa transaksi juga dibersihkan: panel "Transaksi Berhasil" tidak boleh
    // muncul kembali saat pengguna masuk lagi ke Mode Audio.
    resetTransaction();

    setMode('normal');
    navigate('/', { replace: true });
  }, [stopSpeech, stopListening, clearMessages, resetTransaction, setMode, navigate]);

  // Tombol Sahabat: ketukan tunggal/ganda/tiga kali dan tekan lama.
  // Ketukan dihitung setelah jeda singkat agar satu ketukan tidak dieksekusi terlalu cepat.
  const handleFriendTap = () => {
    if (friendLongPressRef.current) {
      friendLongPressRef.current = false;
      return;
    }

    friendTapCountRef.current += 1;
    if (friendTapTimerRef.current) clearTimeout(friendTapTimerRef.current);

    friendTapTimerRef.current = setTimeout(() => {
      const tapCount = friendTapCountRef.current;
      friendTapCountRef.current = 0;

      if (tapCount === 1) {
        stopSpeech();
        const message = isSupported
          ? `${pageLabel}. Anda dapat menekan dan menahan tombol Bicara, atau mengetik perintah. Contoh: cek saldo, transfer lima puluh ribu ke Budi, bayar QRIS di Sumeleh Coffee, atau bantuan.`
          : `${pageLabel}. Pengenalan suara tidak tersedia di peramban ini, namun Anda tetap dapat mengetik perintah pada kotak teks di bawah.`;
        setAnnouncement(message);
        setStatus('response');
        speakText(message);
        return;
      }

      if (tapCount === 2) {
        const message = 'Menu kendali Sahabat. Anda dapat mengatakan bantuan, ulangi instruksi, kembali, atau batalkan aktivitas. Anda juga dapat mengetikkan perintah yang sama.';
        setAnnouncement(message);
        setStatus('response');
        speakText(message);
        return;
      }

      if (tapCount >= 3) {
        stopSpeech();
        if (micSessionRef.current) {
          micSessionRef.current = false;
          stopListening();
        }
        setStatus('ready');
        setAnnouncement('Aktivitas suara sementara dibatalkan. Anda dapat melanjutkan dengan menekan Bicara atau mengetik perintah.');
        speakText('Aktivitas suara dibatalkan.');
      }
    }, 360);
  };

  const handleFriendPointerDown = () => {
    friendLongPressRef.current = false;
    if (friendTapTimerRef.current) {
      clearTimeout(friendTapTimerRef.current);
      friendTapTimerRef.current = null;
    }

    friendTimerRef.current = setTimeout(() => {
      friendLongPressRef.current = true;
      friendTapCountRef.current = 0;
      stopAllAudio();
      setAnnouncement('Suara dihentikan.');
    }, 900);

    friendBackTimerRef.current = setTimeout(() => {
      friendLongPressRef.current = true;
      friendTapCountRef.current = 0;
      stopSpeech();
      stopListening();
      micSessionRef.current = false;
      navigate(-1);
    }, 2500);

    exitTimerRef.current = setTimeout(() => {
      friendLongPressRef.current = true;
      friendTapCountRef.current = 0;
      exitAudioMode();
    }, 5000);
  };

  const handleFriendPointerUp = () => {
    if (friendTimerRef.current) {
      clearTimeout(friendTimerRef.current);
      friendTimerRef.current = null;
    }
    if (friendBackTimerRef.current) {
      clearTimeout(friendBackTimerRef.current);
      friendBackTimerRef.current = null;
    }
    if (exitTimerRef.current) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  };

  // Nonaktifkan mikrofon otomatis saat proses input PIN aktif
  useEffect(() => {
    const handlePinActive = (e) => {
      const active = Boolean(e.detail?.active);
      setIsPinActive(active);
      if (active) {
        micSessionRef.current = false;
        stopListening();
        setAnnouncement('Input PIN aktif. Mikrofon dan kotak teks dinonaktifkan sementara demi keamanan.');
      } else {
        // Setelah keypad PIN ditutup, kembalikan status agar tidak tertinggal
        // pada pesan "Input PIN aktif" yang sudah tidak berlaku.
        setStatus('ready');
        setAnnouncement(
          'Input PIN ditutup. Mikrofon dan kotak teks dapat digunakan kembali.'
        );
      }
    };
    window.addEventListener('sahabatpay:pin-active', handlePinActive);
    return () => window.removeEventListener('sahabatpay:pin-active', handlePinActive);
  }, [stopListening]);

  // Mulai mendengarkan
  const handleMicStart = () => {
    if (!isSupported || micSessionRef.current || isInputLocked) return;

    micSessionRef.current = true;

    stopSpeech();
    setStatus('listening');
    setAnnouncement('Mendengarkan. Silakan ucapkan perintah Anda.');

    startListening();
  };

  // Berhenti mendengarkan dan memproses
  const handleMicStop = () => {
    if (!micSessionRef.current) return;

    micSessionRef.current = false;

    setStatus('processing');
    setAnnouncement('Sedang memproses perintah Anda.');

    stopListening();
  };

  const handleMicCancel = () => {
    handleMicStop();
  };

  // Keyboard support
  const handleMicKeyDown = (event) => {
    if (event.repeat) return;

    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      handleMicStart();
    }
  };

  const handleMicKeyUp = (event) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      handleMicStop();
    }
  };

  // Escape dari seluruh interface (kecuali sedang mengetik)
  useEffect(() => {
    const handleEscape = (event) => {
      if (event.key !== 'Escape') return;

      // Dialog (mis. keypad PIN) menangani Escape sendiri. Jangan keluar dari
      // Mode Audio saat pengguna hanya ingin menutup dialog.
      if (event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]')) return;

      const active = document.activeElement;
      if (active && inputRef.current && active === inputRef.current) {
        // Saat fokus di kotak teks, Escape hanya membersihkan draft.
        setDraft('');
        return;
      }

      exitAudioMode();
    };

    window.addEventListener('keydown', handleEscape);

    return () => {
      window.removeEventListener('keydown', handleEscape);
    };
  }, [exitAudioMode]);

  // Kirim perintah teks melalui pipeline yang sama dengan perintah suara
  const handleSubmitText = async (event) => {
    event.preventDefault();

    const text = draft.trim();
    if (!text || isInputLocked) return;

    setDraft('');
    setStatus('processing');
    setAnnouncement(`Perintah Anda: ${text}`);

    const accepted = await submitTextCommand(text);

    // Kembalikan teks bila perintah tidak diterima (mis. masih diproses).
    if (!accepted) {
      setDraft((current) => (current ? current : text));
    }

    inputRef.current?.focus();
  };

  const statusLabels = {
    ready: 'SIAP',
    listening: 'MENDENGARKAN',
    processing: 'MEMPROSES',
    response: 'SAHABATPAY BERBICARA',
    error: 'TERJADI KENDALA',
  };

  const statusColors = {
    ready: 'bg-brand-forest/90 border-brand-emerald/60',
    listening: 'bg-brand-coral/90 border-brand-coral',
    processing: 'bg-amber-900/90 border-amber-400',
    response: 'bg-brand-emerald/90 border-emerald-400',
    error: 'bg-red-950 border-brand-coral',
  };

  const effectiveStatus = isProcessingCommand ? 'processing' : status;

  return (
    <main
      className="fixed inset-0 z-[100] h-[100dvh] overflow-hidden bg-[#0A1F1B] text-white flex flex-col"
      aria-label="Antarmuka Mode Audio SahabatPay"
    >
      {/* LAYAR ATAS: Zona Informasi, Percakapan & Tombol Sahabat.
          Memakai flex-1 agar mendapat sisa ruang setelah zona perintah;
          pada layar pendek area ini bisa digulir tanpa memotong tombol. */}
      <section
        aria-label="Zona Informasi Mode Audio"
        className="flex-1 min-h-0 w-full max-w-xl mx-auto px-4 pt-1.5 pb-1 sm:px-6 flex flex-col gap-1 overflow-y-auto"
      >
        <header className="shrink-0 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black tracking-wide whitespace-nowrap">
              SAHABATPAY{' '}
              <span className="text-amber-300 font-bold text-[11px] sm:text-xs">• Mode Audio</span>
            </h1>
            <p className="text-slate-300 text-xs sm:text-sm font-semibold truncate">
              {pageLabel}
              {isAuthenticated && user ? ` • Saldo: ${formatRupiah(balance)}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleMute}
              aria-pressed={isMuted}
              className="min-h-[44px] min-w-[44px] justify-center p-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-bold flex items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              aria-label={isMuted ? 'Nyalakan suara asisten' : 'Bisukan suara asisten'}
              title={isMuted ? 'Nyalakan suara asisten' : 'Bisukan suara asisten'}
            >
              {isMuted ? (
                <VolumeX size={14} aria-hidden="true" />
              ) : (
                <Volume2 size={14} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                navigate(-1);
              }}
              className="min-h-[44px] min-w-[44px] justify-center p-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-bold flex items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              aria-label="Kembali ke halaman sebelumnya"
            >
              <ArrowLeft size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={exitAudioMode}
              className="min-h-[44px] min-w-[44px] justify-center p-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-bold flex items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              aria-label="Keluar dari Mode Audio"
            >
              <LogOut size={14} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Status ringkas: satu-satunya live region agar screen reader tidak ganda.
            Disembunyikan saat panel transaksi tampil karena panel sudah punya
            status sendiri dan layar pendek butuh ruang. */}
        {!isTxPanelVisible && (
          <div
            className={`shrink-0 rounded-xl border px-3 py-1 text-center transition-colors ${statusColors[effectiveStatus]}`}
          >
            <p className="text-[11px] sm:text-xs leading-snug">
              <span className="font-black tracking-wide">{statusLabels[effectiveStatus]}</span>
              <span className="mx-1 text-white/50" aria-hidden="true">
                •
              </span>
              <span className="font-medium line-clamp-1">{announcement}</span>
            </p>
          </div>
        )}

        {/* Pengumuman untuk screen reader. Saat suara aktif, TTS sudah membacakan
            agar tidak terjadi pengumuman ganda; saat dibisukan, live region ini
            yang menyampaikan perubahan status. */}
        <p
          className="sr-only"
          role="status"
          aria-live={isMuted ? 'polite' : 'off'}
          aria-atomic="true"
        >
          {announcement}
        </p>

        {/* Slot utama: panel transaksi mengambil alih area percakapan saat
            transaksi aktif, agar tidak ada konten yang terpotong pada layar
            pendek. Riwayat percakapan tetap utuh dan muncul kembali setelah
            transaksi selesai. */}
        {isTxPanelVisible ? (
          <div className="shrink-0 flex flex-col gap-1">
            {/* Ringkasan jawaban terakhir tetap terlihat agar perintah
                informatif (mis. "cek saldo") tidak hilang di balik panel
                transaksi. */}
            {latestAssistantMessage &&
              latestAssistantMessage.at > lastTxChangeRef.current + 250 && (
              <p className="rounded-xl bg-white/10 border border-white/15 px-2.5 py-1 text-[11px] sm:text-xs leading-snug text-slate-100 line-clamp-2">
                <span className="sr-only">Asisten berkata: </span>
                {latestAssistantMessage.text}
              </p>
            )}
            <div className="shrink-0 rounded-2xl">
              <VoiceTransactionModal variant="inline" />
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-[112px] flex flex-col rounded-2xl border border-white/15 bg-black/25 overflow-hidden">
            <div className="shrink-0 px-3 py-1.5 border-b border-white/10">
              <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-300">
                Percakapan Asisten
              </span>
            </div>
            <div
              ref={logRef}
              role="log"
              aria-live="off"
              aria-label="Riwayat percakapan asisten"
              tabIndex={0}
              className="flex-1 min-h-0 overflow-y-auto px-3 py-2 flex flex-col gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white rounded-b-2xl"
            >
              {messages.length === 0 ? (
                <p className="text-[11px] sm:text-xs text-slate-400 leading-relaxed">
                  Belum ada percakapan. Ucapkan atau ketik perintah seperti "cek saldo",
                  "transfer lima puluh ribu ke Budi", atau "bayar QRIS di Sumeleh Coffee".
                </p>
              ) : (
                messages.map((message) => (
                  <p
                    key={message.id}
                    className={`text-[11px] sm:text-xs leading-snug rounded-xl px-2.5 py-1.5 max-w-[92%] ${
                      message.role === 'user'
                        ? 'self-end bg-brand-emerald/25 border border-brand-emerald/40 text-emerald-50'
                        : 'self-start bg-white/10 border border-white/15 text-slate-100'
                    }`}
                  >
                    <span className="sr-only">
                      {message.role === 'user' ? 'Anda berkata: ' : 'Asisten berkata: '}
                    </span>
                    {message.text}
                  </p>
                ))
              )}
            </div>
          </div>
        )}

        {/* Tombol Sahabat (Zona Atas) */}
        <button
          type="button"
          onClick={handleFriendTap}
          onPointerDown={handleFriendPointerDown}
          onPointerUp={handleFriendPointerUp}
          onPointerLeave={handleFriendPointerUp}
          onPointerCancel={handleFriendPointerUp}
          className={`shrink-0 w-full rounded-2xl bg-brand-coral hover:bg-brand-coral/90 active:scale-[0.99] border-4 border-white/60 shadow-lg flex items-center justify-center gap-2 px-2 focus-visible:outline focus-visible:outline-4 focus-visible:outline-white focus-visible:outline-offset-2 transition-all select-none touch-manipulation min-h-[56px]`}
          aria-label="Tombol Sahabat. Ketuk untuk mendengar panduan. Tahan untuk menghentikan suara. Tahan lebih lama untuk kembali."
        >
          <Hand size={22} strokeWidth={2.5} aria-hidden="true" />
          <span className="text-sm sm:text-base font-black text-center">
            TOMBOL SAHABAT
          </span>
          <span className="text-white/90 text-[10px] sm:text-xs text-center hidden sm:inline">
            1x panduan • 2x menu • tahan hentikan suara
          </span>
        </button>
      </section>

      {/* LAYAR BAWAH: Zona Perintah Suara & Input Teks (tinggi tetap agar
          tidak menghimpit panel transaksi di atasnya) */}
      <section
        aria-label="Zona Perintah Suara dan Teks"
        className="shrink-0 w-full max-w-xl mx-auto px-4 pt-2 pb-3 sm:px-6 flex flex-col gap-2"
      >
        <button
          type="button"
          onPointerDown={handleMicStart}
          onPointerUp={handleMicStop}
          onPointerLeave={handleMicCancel}
          onPointerCancel={handleMicCancel}
          onKeyDown={handleMicKeyDown}
          onKeyUp={handleMicKeyUp}
          onBlur={handleMicStop}
          disabled={!isSupported || isInputLocked}
          className={`w-full rounded-3xl border-4 shadow-lg flex flex-col items-center justify-center gap-1.5 focus-visible:outline focus-visible:outline-4 focus-visible:outline-white focus-visible:outline-offset-2 transition-all select-none touch-manipulation ${
            isTxPanelVisible ? 'h-16' : 'h-20'
          } ${
            isListening
              ? 'bg-brand-coral border-white animate-pulse'
              : 'bg-brand-emerald hover:bg-brand-emerald/90 active:scale-[0.99] border-emerald-300'
          } disabled:bg-slate-700 disabled:border-slate-500 disabled:cursor-not-allowed`}
          aria-label={
            isListening
              ? 'Sedang mendengarkan. Lepaskan tombol untuk memproses perintah.'
              : 'Bicara. Tekan dan tahan untuk berbicara, kemudian lepaskan.'
          }
        >
          {isListening ? (
            <MicOff size={isTxPanelVisible ? 26 : 32} strokeWidth={2.5} aria-hidden="true" />
          ) : (
            <Mic size={isTxPanelVisible ? 26 : 32} strokeWidth={2.5} aria-hidden="true" />
          )}

          <span className={`font-black ${isTxPanelVisible ? 'text-base' : 'text-lg sm:text-xl'}`}>
            {isListening ? 'MENDENGARKAN' : 'BICARA'}
          </span>

          <span
            className={`text-green-100 text-[10px] sm:text-xs text-center px-3 ${
              isTxPanelVisible ? 'hidden' : 'hidden sm:block'
            }`}
          >
            {!isSupported
              ? 'Pengenalan suara tidak tersedia. Gunakan kotak teks di bawah.'
              : isListening
              ? 'Lepaskan untuk memproses perintah'
              : 'Tekan dan tahan area ini untuk berbicara'}
          </span>
        </button>

        {/* INPUT TEKS PERMANEN */}
        <form onSubmit={handleSubmitText} className="shrink-0 w-full flex items-stretch gap-2">
          <label htmlFor="audio-command-input" className="sr-only">
            Ketik perintah untuk asisten SahabatPay
          </label>
          <input
            id="audio-command-input"
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ketik perintah atau tanyakan sesuatu..."
            autoComplete="off"
            autoCorrect="off"
            spellCheck="false"
            enterKeyHint="send"
            disabled={isInputLocked}
            aria-describedby="audio-command-help"
            className="flex-1 min-w-0 rounded-2xl bg-white text-brand-charcoal placeholder:text-slate-500 px-4 border-2 border-white/70 text-base focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber-300 disabled:bg-slate-300 disabled:text-slate-600 min-h-[64px]"
          />
          <button
            type="submit"
            disabled={!draft.trim() || isInputLocked}
            className="shrink-0 rounded-2xl bg-amber-300 text-[#0A1F1B] font-black text-base flex items-center justify-center gap-1.5 px-4 hover:bg-amber-200 disabled:bg-slate-600 disabled:text-slate-400 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white min-h-[64px] min-w-[64px]"
            aria-label="Kirim perintah teks"
          >
            <Send size={20} aria-hidden="true" />
            <span className="hidden sm:inline">Kirim</span>
          </button>
        </form>

        <p id="audio-command-help" className="shrink-0 text-center text-slate-400 text-[10px] sm:text-xs">
          {isInputLocked ? (
            <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
              <Lock size={11} aria-hidden="true" /> PIN hanya melalui keypad layar. Kotak teks dikunci sementara.
            </span>
          ) : (
            'Tekan Enter untuk mengirim. PIN tidak boleh diketik di sini.'
          )}
        </p>
      </section>
    </main>
  );
}
