import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import '../reloadOnStaleChunk';
import ErrorBoundary from '../components/ErrorBoundary';
import BreakerApp from './BreakerApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary where="this page">
      <BreakerApp />
    </ErrorBoundary>
  </StrictMode>,
);
