
import { useState, useRef, useCallback, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useA11y } from '../context/A11yContext';
import { useAuth } from '../context/AuthContext';
import { useWallet } from '../context/WalletContext';
import { useAudioGuidance } from './useAudioGuidance';
import { interpretVoiceIntent } from '../services/aiIntentService';
import { addSavedRecipient } from '../services/recipientService';
import { findRegisteredUser } from '../services/userService';
import { useVoiceTransaction } from '../context/VoiceTransactionContext';

import {
  PAGE_CONTEXT_INFO,
  COMMAND_REGISTRY,
  normalizeVoiceText,
  findMatchingCommand,
} from '../services/voiceCommandRegistry';
import { addMessage } from '../services/assistantConversation';

// ============================================================
// HOOK UTAMA
// ============================================================

export function useVoiceCommand() {
  const navigate = useNavigate();
  const location = useLocation();

  const { user, loginDemo, logout } = useAuth();

  const {
    mode,
    setMode,
    setTremorShieldEnabled,
    setCognitiveDelayEnabled,
    setTremorDuration,
  } = useA11y();

  const { balance, transactions } = useWallet();
  const { handleVoiceInput: handleTransactionVoiceInput } = useVoiceTransaction();

  const {
    speakText,
    stopSpeech,
    repeatLastSpeech,
    playSuccessSound,
    playErrorSound,
  } = useAudioGuidance();

  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [lastCommand, setLastCommand] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSupported, setIsSupported] = useState(true);
  const [isProcessingCommand, setIsProcessingCommand] = useState(false);

  const recognitionRef = useRef(null);
  const isProcessingRef = useRef(false);
  const executeCommandRef = useRef(null);
  // Mencegah perintah teks dieksekusi ganda saat masih diproses.
  const textProcessingRef = useRef(false);
  // State machine terstruktur untuk alur Voice-Driven Add Recipient
  const recipientFlowRef = useRef({ step: 'idle', alias: '', phone: '' });

  // Ref khusus untuk push-to-talk.
  const pendingTranscriptRef = useRef('');
  const recognitionActiveRef = useRef(false);
  const shouldProcessRef = useRef(false);

  // ----------------------------------------------------------
  // INISIALISASI SPEECH RECOGNITION
  // ----------------------------------------------------------

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const SpeechRecognitionClass =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognitionClass) {
      setIsSupported(false);
      return;
    }

    const recognition = new SpeechRecognitionClass();

    recognition.lang = 'id-ID';
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      recognitionActiveRef.current = true;
      shouldProcessRef.current = false;
      pendingTranscriptRef.current = '';

      setIsListening(true);
      setErrorMessage('');
      setTranscript('');

      isProcessingRef.current = false;
    };

    recognition.onresult = (event) => {
      const result = event.results[event.results.length - 1];
      const recognizedText = result?.[0]?.transcript?.trim();

      if (!recognizedText) return;

      // Tampung hasil pengenalan suara.
      // Command belum dijalankan sampai tombol dilepas.
      pendingTranscriptRef.current = recognizedText;
      setTranscript(recognizedText);
    };

    recognition.onerror = (event) => {
      recognitionActiveRef.current = false;
      pendingTranscriptRef.current = '';
      shouldProcessRef.current = false;

      setIsListening(false);
      isProcessingRef.current = false;

      if (event.error === 'aborted') return;

      playErrorSound();

      if (event.error === 'not-allowed') {
        const err =
          'Izin mikrofon ditolak. Silakan izinkan akses mikrofon di peramban Anda untuk menggunakan Voice Command.';

        setErrorMessage(err);
        speakText(err);
      } else if (event.error === 'no-speech') {
        const err =
          'Suara tidak terdeteksi. Silakan tekan tombol Bicara dan coba lagi.';

        setErrorMessage(err);
        speakText(err);
      } else {
        const err = 'Gagal mengenali suara. Silakan coba lagi.';
        setErrorMessage(err);
      }
    };

    recognition.onend = () => {
      recognitionActiveRef.current = false;
      setIsListening(false);

      // Jangan proses jika pengguna belum melepas tombol.
      if (!shouldProcessRef.current) return;

      shouldProcessRef.current = false;

      const text = pendingTranscriptRef.current;
      pendingTranscriptRef.current = '';

      if (text) {
        executeCommandRef.current?.(text);
      }
    };

    recognitionRef.current = recognition;

    return () => {
      recognitionActiveRef.current = false;
      pendingTranscriptRef.current = '';
      shouldProcessRef.current = false;

      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Recognition mungkin sudah berhenti.
        }
      }
    };
  }, [playErrorSound, speakText]);

  // ----------------------------------------------------------
  // CONTEXT UNTUK COMMAND HANDLER
  // ----------------------------------------------------------

  const buildContext = useCallback(() => ({
    navigate,
    currentPath: location.pathname,
    user,
    loginDemo,
    logout,
    balance,
    transactions,
    mode,
    setMode,
    setTremorShieldEnabled,
    setCognitiveDelayEnabled,
    setTremorDuration,
    speakText,
    stopSpeech,
    repeatLastSpeech,
    playSuccessSound,
    playErrorSound,
  }), [
    navigate,
    location.pathname,
    user,
    loginDemo,
    logout,
    balance,
    transactions,
    mode,
    setMode,
    setTremorShieldEnabled,
    setCognitiveDelayEnabled,
    setTremorDuration,
    speakText,
    stopSpeech,
    repeatLastSpeech,
    playSuccessSound,
    playErrorSound,
  ]);

  // ----------------------------------------------------------
  // EKSEKUSI COMMAND LOKAL DAN AI FALLBACK
  // ----------------------------------------------------------

  const executeCommandFromText = useCallback(
    async (rawText) => {
      const clean = normalizeVoiceText(rawText);

      setLastCommand(rawText);

      // Catat perintah pengguna ke riwayat percakapan. Titik ini dipakai
      // bersama oleh input suara dan input teks (satu pipeline).
      addMessage('user', rawText);

      // 0. Prioritaskan Voice Transaction Orchestrator (Transfer & Top Up langsung)
      try {
        if (handleTransactionVoiceInput && handleTransactionVoiceInput(rawText)) {
          return;
        }
      } catch (txErr) {
        console.warn('Voice transaction orchestrator handling error:', txErr);
      }

      const ctx = buildContext();

      // 0A. State Machine: Voice-Driven Add Recipient
      const flow = recipientFlowRef.current;
      if (flow.step !== 'idle') {
        if (/^(batal|batalkan|kembali|saya\s+berubah\s+pikiran|keluar)$/.test(clean)) {
          recipientFlowRef.current = { step: 'idle', alias: '', phone: '' };
          playSuccessSound();
          speakText('Penambahan penerima baru dibatalkan.');
          return;
        }

        if (flow.step === 'awaiting_name') {
          const aliasText = String(rawText || '').trim().slice(0, 50);
          if (aliasText.length < 2) {
            playErrorSound();
            speakText('Nama penerima terlalu pendek. Silakan sebutkan kembali nama atau alias penerima.');
            return;
          }
          recipientFlowRef.current = { step: 'awaiting_phone', alias: aliasText, phone: '' };
          playSuccessSound();
          navigate('/recipients', { state: { openAddModal: true, voiceDraft: { alias: aliasText, phone: '' } } });
          speakText(`Nama penerima ${aliasText}. Sekarang sebutkan nomor telepon penerima minimal sembilan digit.`);
          return;
        }

        if (flow.step === 'awaiting_phone') {
          const digits = String(rawText || '').replace(/\D/g, '');
          if (digits.length < 9) {
            playErrorSound();
            speakText('Nomor telepon belum lengkap atau kurang dari sembilan digit. Silakan ulangi nomor telepon penerima.');
            return;
          }
          const myDigits = String(ctx.user?.phone || '').replace(/\D/g, '');
          if (myDigits && digits === myDigits) {
            playErrorSound();
            speakText('Anda tidak dapat menyimpan nomor telepon Anda sendiri. Silakan sebutkan nomor penerima lain.');
            return;
          }
          const registered = findRegisteredUser(digits);
          recipientFlowRef.current = { step: 'awaiting_confirm', alias: flow.alias, phone: digits };
          playSuccessSound();
          navigate('/recipients', { state: { openAddModal: true, voiceDraft: { alias: flow.alias, phone: digits } } });
          const regNote = registered
            ? `Nomor terdaftar atas nama ${registered.name}.`
            : 'Nomor belum terdaftar di SahabatPay, sehingga akan disimpan sebagai penerima simulasi.';
          speakText(
            `Tinjau penerima baru: Nama ${flow.alias}, nomor ${digits.split('').join(' ')}. ${regNote} Katakan Simpan atau Setuju untuk menyimpan, atau Batal untuk membatalkan.`
          );
          return;
        }

        if (flow.step === 'awaiting_confirm') {
          if (/^(simpan|ya|iya|setuju|lanjut|benar|oke|ok)$/.test(clean)) {
            const ownerId = ctx.user?.id || ctx.user?.phone || '';
            const res = addSavedRecipient(ownerId, ctx.user?.phone || '', flow.phone, flow.alias);
            recipientFlowRef.current = { step: 'idle', alias: '', phone: '' };
            if (res.success) {
              playSuccessSound();
              window.dispatchEvent(new CustomEvent('sahabatpay:recipients-updated'));
              navigate('/recipients', { state: { openAddModal: false } });
              const simMsg = res.recipient?.isDemo
                ? ' sebagai penerima simulasi'
                : '';
              speakText(`Penerima ${res.recipient.alias} berhasil disimpan${simMsg}.`);
            } else {
              playErrorSound();
              speakText(`Gagal menyimpan penerima: ${res.error}`);
            }
            return;
          }
          playErrorSound();
          speakText('Katakan Simpan atau Setuju untuk menyimpan penerima, atau katakan Batal.');
          return;
        }
      }

      // Trigger Voice-Driven Add Recipient
      if (
        /^(saya\s+(mau|ingin)\s+)?(menambahkan|tambah|tambahkan|simpan)\s+(penerima|nomor\s+tujuan|nomor\s+baru)(\s+baru)?$/.test(clean) ||
        /^tambah\s+penerima$/.test(clean)
      ) {
        if (!ctx.user) {
          playErrorSound();
          speakText('Silakan masuk ke akun terlebih dahulu untuk menambahkan penerima.');
          return;
        }
        recipientFlowRef.current = { step: 'awaiting_name', alias: '', phone: '' };
        playSuccessSound();
        navigate('/recipients', { state: { openAddModal: true, voiceDraft: { alias: '', phone: '' } } });
        speakText('Membuka formulir tambah penerima. Silakan sebutkan nama atau alias penerima yang ingin Anda simpan.');
        return;
      }

      // Cari command di registry lokal (sumber tunggal untuk suara & teks).
      const runRegisteredCommand = (commandText) => {
        const cmd = findMatchingCommand(commandText);

        if (!cmd) return false;

        try {
          cmd.handler({
            ...ctx,
            rawText,
            clean: commandText,
          });
        } catch (err) {
          console.error('Voice command handler error:', err);

          playErrorSound();
          speakText(
            'Maaf, perintah mengalami kendala. Silakan coba kembali.'
          );
        }

        return true;
      };

      // Prioritas pertama: command lokal.
      if (runRegisteredCommand(clean)) return;

      // Jangan kirim ucapan berpotensi sensitif ke AI.
      const sensitivePatterns = [
        /\b(pin|password|kata sandi|sandi)\b/i,
        /\b\d{6,}\b/,
        /\b\d+\s*(ribu|juta|miliar)\b/i,
        /\b(nomor rekening|rekening|nomor hp|nomor telepon)\b/i,
      ];

      const containsSensitiveData = sensitivePatterns.some((pattern) =>
        pattern.test(rawText)
      );

      if (containsSensitiveData) {
        playErrorSound();

        speakText(
          'Maaf, perintah tersebut belum dikenali. Demi keamanan, silakan gunakan tombol dan formulir yang tersedia di aplikasi.'
        );

        return;
      }

      // AI hanya dipakai ketika registry lokal gagal.
      try {
        speakText('Sebentar, saya sedang memahami perintah Anda.');

        const result = await interpretVoiceIntent(rawText);

        if (result?.command && runRegisteredCommand(result.command)) {
          return;
        }

        playErrorSound();

        speakText(
          'Maaf, saya belum memahami maksud Anda. Silakan coba dengan kalimat lain.'
        );
      } catch (error) {
        console.warn('AI intent fallback error:', error);

        playErrorSound();

        speakText(
          'Perintah belum dikenali dan bantuan AI sedang tidak tersedia. Silakan gunakan perintah yang lebih sederhana.'
        );
      }
    },
    [buildContext, playErrorSound, speakText]
  );

  // Selalu gunakan callback terbaru.
  executeCommandRef.current = executeCommandFromText;

  // ----------------------------------------------------------
  // PUSH-TO-TALK: MULAI MENDENGARKAN
  // ----------------------------------------------------------

  const startListening = useCallback(() => {
    if (!isSupported) {
      const err =
        'Peramban Anda belum mendukung fitur Voice Command. Silakan gunakan peramban yang mendukung pengenalan suara.';

      setErrorMessage(err);
      speakText(err);
      return;
    }

    if (!recognitionRef.current || recognitionActiveRef.current) {
      return;
    }

    try {
      stopSpeech();

      setTranscript('');
      setErrorMessage('');

      pendingTranscriptRef.current = '';
      shouldProcessRef.current = false;
      isProcessingRef.current = false;

      recognitionRef.current.start();
    } catch (err) {
      console.warn('Recognition start error:', err);

      setErrorMessage(
        'Mikrofon belum siap. Silakan tekan tombol Bicara kembali.'
      );
    }
  }, [isSupported, stopSpeech, speakText]);

  // ----------------------------------------------------------
  // PUSH-TO-TALK: BERHENTI DAN PROSES UCAPAN
  // ----------------------------------------------------------

  const stopListening = useCallback(() => {
    // Pengguna telah melepas tombol Bicara.
    shouldProcessRef.current = true;

    if (recognitionActiveRef.current && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (error) {
        console.warn('Recognition stop error:', error);
      }
    } else {
      // Menangani kondisi browser yang menghentikan
      // recognition sebelum pengguna melepas tombol.
      const text = pendingTranscriptRef.current;

      pendingTranscriptRef.current = '';
      shouldProcessRef.current = false;

      setIsListening(false);

      if (text) {
        executeCommandRef.current?.(text);
      }
    }
  }, []);

  // ----------------------------------------------------------
  // INPUT TEKS: PIPELINE YANG SAMA DENGAN SUARA
  // ----------------------------------------------------------

  /**
   * Mengeksekusi perintah yang diketik pengguna.
   *
   * Memakai executeCommandFromText yang identik dengan input suara, sehingga
   * normalisasi, registry, orkestrator transaksi, guard data sensitif, dan
   * fallback AI berjalan sama persis. Tidak ada jalur autentikasi alternatif:
   * PIN tetap hanya dapat dimasukkan melalui keypad layar.
   *
   * @param {string} rawText
   * @returns {Promise<boolean>} true jika perintah diterima untuk diproses
   */
  const submitTextCommand = useCallback(
    async (rawText) => {
      const text = String(rawText || '').trim();

      if (!text) return false;
      if (textProcessingRef.current) return false;
      if (isListening) {
        speakText('Sedang mendengarkan. Lepaskan tombol Bicara terlebih dahulu.');
        return false;
      }

      textProcessingRef.current = true;
      setIsProcessingCommand(true);

      // Beri tahu pengguna hanya jika pemrosesan terasa lama (mis. fallback AI).
      const slowTimer = setTimeout(() => {
        speakText('Sedang memproses perintah Anda.');
      }, 900);

      try {
        await executeCommandFromText(text);
        return true;
      } finally {
        clearTimeout(slowTimer);
        textProcessingRef.current = false;
        setIsProcessingCommand(false);
      }
    },
    [executeCommandFromText, isListening, speakText]
  );

  // ----------------------------------------------------------
  // DATA YANG DIKEMBALIKAN HOOK
  // ----------------------------------------------------------

  return {
    isSupported,
    isListening,
    isProcessingCommand,
    transcript,
    lastCommand,
    errorMessage,
    startListening,
    stopListening,
    submitTextCommand,
    commandRegistry: COMMAND_REGISTRY,
    currentPath: location.pathname,
  };
}