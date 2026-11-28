import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { OrgProvider, useOrg } from './lib/org';
import { applyTheme } from './lib/theme';
import { applySavedBrand } from './lib/brand';
import { Shell } from './components/Shell';
import { ChatProvider } from './lib/chat';
import { SignIn } from './pages/SignIn';
import { MfaVerify } from './pages/MfaVerify';
import { Security } from './pages/Security';
import { Home } from './pages/Home';
import { OrgPage } from './pages/OrgPage';
import { Dashboard } from './pages/Dashboard';
import { Onboarding } from './pages/Onboarding';
import { OAuthConsent } from './pages/OAuthConsent';
import { LabUpload } from './pages/LabUpload';
import { SignRequest } from './pages/SignRequest';
import './styles.css';
import { AdminConsole } from './pages/Admin';

applyTheme();
applySavedBrand();

function SignedIn() {
  const { loaded, orgs } = useOrg();
  if (!loaded) return <div className="dr-root center muted">Loading…</div>;
  // First run: no company yet → onboarding (create or join).
  if (orgs.length === 0) {
    return <Routes><Route path="*" element={<Onboarding />} /></Routes>;
  }
  const anyOpen = orgs.some((o) => o.accessible);
  return (
    <ChatProvider><Shell>
      <Routes>
        <Route path="/" element={anyOpen ? <Dashboard /> : <Navigate to="/orgs" replace />} />
        <Route path="/orgs" element={<Home />} />
        <Route path="/welcome" element={<Onboarding />} />
        <Route path="/security" element={<Security />} />
        <Route path="/admin" element={<AdminConsole />} />
        <Route path="/org/:orgId/*" element={<OrgPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell></ChatProvider>
  );
}

function Gate() {
  const { loading, session, currentLevel, nextLevel } = useAuth();
  if (loading) return <div className="dr-root center muted">Loading…</div>;
  if (!session) return <SignIn />;
  // A user with a verified authenticator must complete it on every sign-in.
  if (nextLevel === 'aal2' && currentLevel !== 'aal2') return <MfaVerify />;
  // An AI app (MCP client) asking to use this account: consent screen, no shell.
  if (window.location.pathname.startsWith('/oauth/consent')) return <OAuthConsent />;
  return <OrgProvider><SignedIn /></OrgProvider>;
}

// A testing lab's upload link: public, no sign-in, nothing else of Draco loads.
const labToken = window.location.pathname.match(/^\/lab\/([0-9a-f]{64})\/?$/)?.[1];

// A signing link from a "please sign" email: public in the same way.
const signToken = window.location.pathname.match(/^\/sign\/([0-9a-f]{64})\/?$/)?.[1];

createRoot(document.getElementById('root')!).render(labToken ? <StrictMode><LabUpload token={labToken} /></StrictMode> : signToken ? <StrictMode><SignRequest token={signToken} /></StrictMode> : (
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>
));
