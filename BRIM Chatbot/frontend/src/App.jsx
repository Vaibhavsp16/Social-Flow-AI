import React from 'react';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { AppRoutes } from './routes/AppRoutes';

// A static host without an SPA fallback returns 404 for /p/<slug>, so hosts that cannot be
// configured (a plain nginx directory) need hash routing. Opt in with VITE_ROUTER_MODE=hash.
const useHashRouting = import.meta.env.VITE_ROUTER_MODE === 'hash';

// BASE_URL is the Vite `base`, so the app also works when served from a subdirectory.
// Hash routing keeps the subdirectory in the path and the route in the fragment, so the
// basename must not be applied to the hash location.
const basename = useHashRouting ? '/' : import.meta.env.BASE_URL.replace(/\/$/, '') || '/';

function Shell({ children }) {
  return (
    <AuthProvider>
      <ToastProvider>{children}</ToastProvider>
    </AuthProvider>
  );
}

function App() {
  return useHashRouting ? (
    <HashRouter>
      <Shell>
        <AppRoutes />
      </Shell>
    </HashRouter>
  ) : (
    <BrowserRouter basename={basename}>
      <Shell>
        <AppRoutes />
      </Shell>
    </BrowserRouter>
  );
}

export default App;
