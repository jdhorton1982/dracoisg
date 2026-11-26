import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { Shell } from './components/Shell';
import { SignIn } from './pages/SignIn';
import { MfaVerify } from './pages/MfaVerify';
import { Security } from './pages/Security';
import { Home } from './pages/Home';
import { OrgPage } from './pages/OrgPage';
import './styles.css';

function Gate() {
  const { loading, session, currentLevel, nextLevel } = useAuth();
  if (loading) return <div className="dr-root center muted">Loading…</div>;
  if (!session) return <SignIn />;
  // A user with a verified authenticator must complete it on every sign-in.
  if (nextLevel === 'aal2' && currentLevel !== 'aal2') return <MfaVerify />;
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/security" element={<Security />} />
        <Route path="/org/:orgId/*" element={<OrgPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
