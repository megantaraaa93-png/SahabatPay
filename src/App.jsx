
import { Routes, Route, Navigate } from 'react-router-dom';
import WelcomePage from './pages/WelcomePage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import VerificationPage from './pages/VerificationPage';
import SetupPinPage from './pages/SetupPinPage';
import DashboardPage from './pages/DashboardPage';
import TopUpPage from './pages/TopUpPage';
import TransferPage from './pages/TransferPage';
import QrisPage from './pages/QrisPage';
import TransactionHistoryPage from './pages/TransactionHistoryPage';
import TransactionDetailPage from './pages/TransactionDetailPage';
import ProfilePage from './pages/ProfilePage';
import AccessibilitySettingsPage from './pages/AccessibilitySettingsPage';
import AccountSettingsPage from './pages/AccountSettingsPage';
import AboutPage from './pages/AboutPage';
import RecipientsPage from './pages/RecipientsPage';
import SandboxPage from './pages/SandboxPage';
import EasyTransactionsPage from './pages/EasyTransactionsPage';
import MainLayout from './layouts/MainLayout';
import ProtectedRoute from './components/common/ProtectedRoute';
import { VerificationGuard, SetupPinGuard } from './components/common/OnboardingGuard';
import VoiceCommandButton from './components/a11y/VoiceCommandButton';
import AudioModeInterface from './components/a11y/AudioModeInterface';
import VoiceTransactionModal from './components/a11y/VoiceTransactionModal';
import { useA11y } from './context/A11yContext';

function App() {
  const { isAudioMode } = useA11y();

  return (
    <>
      {/* Routes tetap aktif agar voice command dapat melakukan navigasi */}
      <div className={isAudioMode ? 'hidden' : ''}>
        <Routes>
          {/* Halaman Welcome / Pilihan Mode */}
          <Route path="/" element={<WelcomePage />} />

          {/* Rute Autentikasi Publik */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          {/* Rute Onboarding yang Terlindungi Guard */}
          <Route
            path="/verification"
            element={
              <VerificationGuard>
                <VerificationPage />
              </VerificationGuard>
            }
          />

          <Route
            path="/setup-pin"
            element={
              <SetupPinGuard>
                <SetupPinPage />
              </SetupPinGuard>
            }
          />

          {/* Area Pengguna Terproteksi dengan Layout Utama */}
          <Route element={<MainLayout />}>
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/top-up"
              element={
                <ProtectedRoute>
                  <TopUpPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/transfer"
              element={
                <ProtectedRoute>
                  <TransferPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/qris"
              element={
                <ProtectedRoute>
                  <QrisPage />
                </ProtectedRoute>
              }
            />

            {/* Panel Transaksi terpadu (Easy Mode): Transfer, Isi Saldo, QRIS */}
            <Route
              path="/transaksi"
              element={
                <ProtectedRoute>
                  <EasyTransactionsPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/history"
              element={
                <ProtectedRoute>
                  <TransactionHistoryPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/history/:transactionId"
              element={
                <ProtectedRoute>
                  <TransactionDetailPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/profile"
              element={
                <ProtectedRoute>
                  <ProfilePage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/settings"
              element={<Navigate to="/settings/accessibility" replace />}
            />

            <Route
              path="/settings/accessibility"
              element={
                <ProtectedRoute>
                  <AccessibilitySettingsPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/settings/account"
              element={
                <ProtectedRoute>
                  <AccountSettingsPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/about"
              element={
                <ProtectedRoute>
                  <AboutPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/recipients"
              element={
                <ProtectedRoute>
                  <RecipientsPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/sandbox"
              element={
                <ProtectedRoute>
                  <SandboxPage />
                </ProtectedRoute>
              }
            />
          </Route>

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>

      {/* Voice Assistant untuk Normal dan Easy Mode */}
      {!isAudioMode && <VoiceCommandButton />}

      {/* Interface khusus Audio Mode */}
      {isAudioMode && <AudioModeInterface />}

      {/* Modal / Overlay Transaksi Suara & Keypad PIN Aman */}
      <VoiceTransactionModal />
    </>
  );
}

export default App;
