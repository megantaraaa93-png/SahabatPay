import { useEffect, useSyncExternalStore } from 'react';
import {
  addMessage,
  clearMessages,
  getMessages,
  subscribe,
} from '../services/assistantConversation';
import { audioService } from '../services/audioService';

/**
 * Hook penghubung komponen React ke riwayat percakapan Audio Assistant.
 *
 * Menggunakan useSyncExternalStore agar riwayat tetap sinkron antara input
 * suara dan input teks tanpa menduplikasi state. Setiap teks yang dibacakan
 * asisten (termasuk saat suara dibisukan) juga dicatat sebagai pesan asisten,
 * sehingga pengguna yang memilih mengetik tetap dapat membaca respons.
 */
export function useAssistantConversation() {
  const messages = useSyncExternalStore(subscribe, getMessages, getMessages);

  useEffect(() => {
    // audioService sudah menyaring data sensitif sebelum memberitahu pendengar.
    return audioService.subscribeSpeech((text) => {
      addMessage('assistant', text);
    });
  }, []);

  return {
    messages,
    addMessage,
    clearMessages,
  };
}
