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
  normalizeVoiceText,
  findMatchingCommand,
  COMMAND_REGISTRY,
} = await import('../src/services/voiceCommandRegistry.js');

const {
  parseVoiceCommand,
  parseIndonesianAmount,
  isAddRecipientCommand,
  parseSpokenDigits,
} = await import('../src/services/naturalLanguageParser.js');

const {
  addMessage,
  getMessages,
  clearMessages,
} = await import('../src/services/assistantConversation.js');

const { isPinVerified } = await import('../src/utils/pinResult.js');

const { executeQrisPayment, executeTopUp, executeTransfer, loadUserWallet } = await import(
  '../src/services/walletService.js'
);

const { DEMO_MERCHANTS, generateQrisPayload, findMerchants } = await import('../src/services/merchantService.js');
const { demoUser } = await import('../src/services/demoData.js');

const secondUser = {
  id: 'usr-2',
  name: 'Siti Aminah',
  phone: '081398765432',
  email: 'siti@example.com',
};

describe('Audio Assistant - Input Teks Memakai Pipeline yang Sama dengan Suara', () => {
  it('menormalkan perintah teks dengan aturan yang identik dengan ucapan', () => {
    assert.equal(normalizeVoiceText('Buka halaman transfer'), 'transfer');
    assert.equal(normalizeVoiceText('Tolong bukakan Beranda'), 'beranda');
    assert.equal(normalizeVoiceText('berapa saldo saya'), 'cek saldo');
    assert.equal(normalizeVoiceText('Buka KRIS'), 'qris');

    // Variasi yang tidak masuk peta alias tetap dikenali oleh pola registry.
    assert.ok(findMatchingCommand(normalizeVoiceText('cek uang saya')));
  });

  it('mencocokkan perintah teks ke registry yang sama dengan suara', () => {
    const transferCmd = findMatchingCommand(normalizeVoiceText('buka transfer'));
    assert.ok(transferCmd);
    assert.match(transferCmd.description, /transfer/i);

    const balanceCmd = findMatchingCommand(normalizeVoiceText('berapa saldo saya'));
    assert.ok(balanceCmd);
    assert.match(balanceCmd.description, /saldo/i);

    assert.equal(findMatchingCommand(normalizeVoiceText('halo apa kabar')), null);
    assert.equal(findMatchingCommand(''), null);
  });

  it('tidak pernah menganggap deretan enam digit sebagai perintah', () => {
    // PIN tidak boleh menjadi perintah, baik lewat suara maupun teks.
    assert.equal(findMatchingCommand('123456'), null);
    assert.equal(findMatchingCommand('654321'), null);

    // Parser hanya mengenalinya sebagai nominal, bukan konfirmasi/pembayaran.
    const parsed = parseVoiceCommand('123456');
    assert.equal(parsed.intent, 'AMOUNT_PROVIDED');
    assert.equal(parsed.intent !== 'CONFIRM', true);
  });

  it('registry tetap berisi seluruh kelompok perintah utama', () => {
    assert.ok(COMMAND_REGISTRY.length >= 30);
    const descriptions = COMMAND_REGISTRY.map((c) => c.description).join(' | ');
    assert.match(descriptions, /saldo/i);
    assert.match(descriptions, /transfer/i);
    assert.match(descriptions, /qris/i);
    assert.match(descriptions, /riwayat/i);
    assert.match(descriptions, /bantuan/i);
  });

  it('menyediakan perintah ulangi instruksi dan berhenti berbicara', () => {
    const repeat = findMatchingCommand(normalizeVoiceText('ulangi'));
    assert.ok(repeat);
    assert.match(repeat.description, /ulang/i);

    const stop = findMatchingCommand(normalizeVoiceText('diam'));
    assert.ok(stop);
  });
});

describe('Audio Assistant - Perintah QRIS', () => {
  it('memparsing nominal dan merchant dari satu kalimat', () => {
    const cmd = parseVoiceCommand('Bayar QRIS lima puluh ribu di Sumeleh Coffee');
    assert.equal(cmd.intent, 'QRIS');
    assert.equal(cmd.amount, 50000);
    assert.match(cmd.merchantQuery, /Sumeleh Coffee/i);
  });

  it('memparsing nominal angka dan merchant parsial', () => {
    const cmd = parseVoiceCommand('bayar 25000 di kantin');
    assert.equal(cmd.intent, 'QRIS');
    assert.equal(cmd.amount, 25000);
    assert.match(cmd.merchantQuery, /Kantin/i);
  });

  it('meminta merchant lebih dulu bila nominal belum disebut', () => {
    const cmd = parseVoiceCommand('bayar qris');
    assert.equal(cmd.intent, 'QRIS');
    assert.equal(cmd.amount, null);
    assert.equal(cmd.merchantQuery, null);
  });

  it('tidak merebut perintah navigasi QRIS', () => {
    // Frasa navigasi harus tetap ditangani registry, bukan orkestrator transaksi.
    assert.notEqual(parseVoiceCommand('buka qris').intent, 'QRIS');
    assert.notEqual(parseVoiceCommand('pembayaran qris').intent, 'QRIS');
    assert.notEqual(parseVoiceCommand('bayar di kasir').intent, 'QRIS');

    const navCmd = findMatchingCommand(normalizeVoiceText('pembayaran qris'));
    assert.ok(navCmd);
  });

  it('menolak merchant yang tidak terdaftar saat eksekusi pembayaran', () => {
    const res = executeQrisPayment(demoUser, 'Toko Tidak Ada', 25000);
    assert.equal(res.success, false);
  });

  it('menjalankan pembayaran QRIS dengan idempotency dan pencatatan transaksi', () => {
    clearMessages();
    store.clear();

    const merchant = DEMO_MERCHANTS.find((m) => m.status === 'active');
    const startBalance = loadUserWallet(demoUser).balance;

    const first = executeQrisPayment(
      demoUser,
      generateQrisPayload(merchant),
      25000,
      'IDEMP-AUDIO-QRIS-1'
    );
    assert.equal(first.success, true);
    assert.equal(first.newBalance, startBalance - 25000);
    assert.equal(first.transaction.type, 'qris_payment');

    const replay = executeQrisPayment(
      demoUser,
      generateQrisPayload(merchant),
      25000,
      'IDEMP-AUDIO-QRIS-1'
    );
    assert.equal(replay.success, true);
    assert.equal(replay.isIdempotentReplay, true);
    assert.equal(loadUserWallet(demoUser).balance, startBalance - 25000);
  });
});

describe('Audio Assistant - Akurasi Perintah Suara dan Teks', () => {
  it('mengenali variasi kalimat transfer yang umum diucapkan', () => {
    const variants = [
      ['transfer 50 ribu ke Andi', 50000, 'andi'],
      ['transfer lima puluh ribu rupiah ke Andi', 50000, 'andi'],
      ['transfer 50rb ke Andi', 50000, 'andi'],
      ['tf andi 50rb', 50000, 'andi'],
      ['kirim uang lima puluh ribu ke budi', 50000, 'budi'],
      ['transfer ke Siti Aminah lima puluh ribu', 50000, 'siti aminah'],
      ['transfer seratus dua puluh lima ribu ke Andi', 125000, 'andi'],
      ['transfer 1.5 juta ke Andi', 1500000, 'andi'],
    ];

    variants.forEach(([text, amount, recipientName]) => {
      const parsed = parseVoiceCommand(text);
      assert.equal(parsed.intent, 'TRANSFER', `intent untuk "${text}"`);
      assert.equal(parsed.amount, amount, `nominal untuk "${text}"`);
      assert.equal(parsed.recipientName, recipientName, `penerima untuk "${text}"`);
    });
  });

  it('tidak menebak penerima atau nominal yang belum disebut', () => {
    const noRecipient = parseVoiceCommand('transfer 50 ribu');
    assert.equal(noRecipient.intent, 'TRANSFER');
    assert.equal(noRecipient.recipientName, null);
    assert.equal(noRecipient.amount, 50000);

    const noAmount = parseVoiceCommand('transfer ke Andi');
    assert.equal(noAmount.intent, 'TRANSFER');
    assert.equal(noAmount.amount, null);
    assert.equal(noAmount.recipientName, 'andi');
  });

  it('mengurai nominal dengan sufiks, desimal, dan kata bilangan', () => {
    assert.equal(parseIndonesianAmount('lima puluh ribu rupiah'), 50000);
    assert.equal(parseIndonesianAmount('50 rb'), 50000);
    assert.equal(parseIndonesianAmount('100k'), 100000);
    assert.equal(parseIndonesianAmount('2jt'), 2000000);
    assert.equal(parseIndonesianAmount('1,5 juta'), 1500000);
    assert.equal(parseIndonesianAmount('1.5 juta'), 1500000);
    assert.equal(parseIndonesianAmount('dua juta lima ratus ribu'), 2500000);
    assert.equal(parseIndonesianAmount('seratus dua puluh lima ribu'), 125000);
  });

  it('mengenali perintah tambah penerima dalam beberapa variasi', () => {
    assert.equal(parseVoiceCommand('tambah penerima baru').intent, 'ADD_RECIPIENT');
    assert.equal(parseVoiceCommand('tambahkan kontak baru').intent, 'ADD_RECIPIENT');
    assert.equal(parseVoiceCommand('saya mau menambahkan kontak baru').intent, 'ADD_RECIPIENT');
    assert.equal(isAddRecipientCommand('simpan nomor baru'), true);
    assert.equal(isAddRecipientCommand('transfer 50 ribu ke Andi'), false);
  });

  it('mengubah nomor telepon yang diucapkan menjadi digit', () => {
    assert.equal(
      parseSpokenDigits('nol delapan satu tiga sembilan delapan tujuh enam lima empat tiga dua'),
      '081398765432'
    );
    assert.equal(parseSpokenDigits('0813 9876 5432'), '081398765432');
  });

  it('mendeteksi merchant ambigu alih-alih memilih yang pertama', () => {
    // "Toko" hanya cocok dengan satu merchant, sedangkan "a" cocok dengan banyak.
    assert.equal(findMerchants('Toko').length, 1);
    assert.ok(findMerchants('a').length > 1);
    assert.equal(findMerchants('MERCH-001').length, 1);
  });

  it('mempertahankan kueri merchant mentah agar ambiguitas bisa ditanyakan', () => {
    const parsed = parseVoiceCommand('bayar qris 20 ribu di s');
    assert.equal(parsed.intent, 'QRIS');
    assert.equal(parsed.amount, 20000);
    // Bukan nama merchant pertama, melainkan kueri pengguna apa adanya.
    assert.equal(parsed.merchantQuery, 's');
  });
});

describe('Audio Assistant - Keamanan PIN', () => {
  it('membaca hasil verifikasi PIN sebagai objek, bukan truthy', () => {
    // Regresi: objek { success: false } selalu truthy jika dipakai langsung.
    assert.equal(isPinVerified({ success: true }), true);
    assert.equal(isPinVerified({ success: false, message: 'salah' }), false);
    assert.equal(isPinVerified(false), false);
    assert.equal(isPinVerified(null), false);
    assert.equal(isPinVerified(undefined), false);
    assert.equal(isPinVerified(true), true);
  });

  it('tidak membocorkan PIN pada teks yang dibacakan', async () => {
    const { audioService } = await import('../src/services/audioService.js');
    const sanitized = audioService.sanitizeText('PIN transaksi Anda 123456 jangan dibagikan');
    assert.equal(sanitized.includes('123456'), false);
  });
});

describe('Audio Assistant - Riwayat Percakapan', () => {
  beforeEach(() => {
    clearMessages();
  });

  it('mencatat pesan pengguna dan asisten secara berurutan', () => {
    addMessage('user', 'cek saldo');
    addMessage('assistant', 'Saldo SahabatPay Anda saat ini adalah Rp 2.750.000.');

    const messages = getMessages();
    assert.equal(messages.length, 2);
    assert.equal(messages[0].role, 'user');
    assert.equal(messages[1].role, 'assistant');
  });

  it('tidak menduplikasi respons asisten yang identik berurutan', () => {
    addMessage('assistant', 'Saldo Anda Rp 10.000.');
    addMessage('assistant', 'Saldo Anda Rp 10.000.');
    assert.equal(getMessages().length, 1);
  });

  it('mengabaikan pesan kosong', () => {
    addMessage('assistant', '   ');
    addMessage('user', '');
    assert.equal(getMessages().length, 0);
  });

  it('menyamarkan digit saat pesan menyebut PIN atau kata sandi', () => {
    addMessage('user', 'pin saya 123456');
    const [message] = getMessages();

    assert.equal(message.text.includes('123456'), false);
    assert.match(message.text, /pin saya/i);
    assert.match(message.text, /•+/);
  });

  it('tidak menyamarkan nominal biasa', () => {
    addMessage('user', 'transfer 50000 ke Budi');
    assert.match(getMessages()[0].text, /50000/);
  });

  it('tidak menyamarkan angka pendek pada pesan PIN salah', () => {
    addMessage('assistant', 'PIN salah. Anda memiliki 2 kesempatan lagi.');
    assert.match(getMessages()[0].text, /2 kesempatan/);
  });

  it('membatasi riwayat agar tidak tumbuh tanpa batas', () => {
    for (let i = 0; i < 80; i += 1) {
      addMessage('user', `perintah ${i}`);
    }
    assert.equal(getMessages().length, 60);
    assert.equal(getMessages()[59].text, 'perintah 79');
  });
});

describe('Audio Assistant - Regresi Transaksi Inti', () => {
  beforeEach(() => {
    store.clear();
    localStorage.setItem('sahabatpay_registered_users', JSON.stringify([secondUser]));
  });

  it('transfer tetap memotong saldo tepat sekali', () => {
    const startBalance = loadUserWallet(demoUser).balance;
    const res = executeTransfer(demoUser, secondUser, 50000, 'uji', 'IDEMP-TF-AUDIO-1');
    assert.equal(res.success, true);
    assert.equal(res.newBalance, startBalance - 50000);
  });

  it('top up tetap menambah saldo dan tercatat', () => {
    const startBalance = loadUserWallet(demoUser).balance;
    const res = executeTopUp(demoUser, 100000, 'Virtual Account Instan (VA)', {
      methodId: 'virtual_account',
    });
    assert.equal(res.success, true);
    assert.equal(res.newBalance, startBalance + 100000);
    assert.equal(res.transaction.type, 'top_up');
  });

  it('parser nominal tetap konsisten untuk input teks', () => {
    assert.equal(parseIndonesianAmount('50 ribu'), 50000);
    assert.equal(parseIndonesianAmount('Rp 1.500.000'), 1500000);
    assert.equal(parseIndonesianAmount('dua setengah juta'), 2500000);
  });
});
