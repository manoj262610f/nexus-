import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FirebaseProvider } from './firebase/FirebaseProvider';
import { OperatingModeProvider } from './context/OperatingModeContext';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary
    resetKey="root"
    onReturnHome={() => {
      window.location.assign('/');
    }}
  >
    <OperatingModeProvider>
      <FirebaseProvider>
        <App />
      </FirebaseProvider>
    </OperatingModeProvider>
  </ErrorBoundary>
);
