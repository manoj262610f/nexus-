import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FirebaseProvider } from './firebase/FirebaseProvider';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary
    resetKey="root"
    onReturnHome={() => {
      window.location.assign('/');
    }}
  >
    <FirebaseProvider>
      <App />
    </FirebaseProvider>
  </ErrorBoundary>
);
