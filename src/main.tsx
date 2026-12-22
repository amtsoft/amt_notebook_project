import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { getState } from './state/store';
import { openDocumentCount } from './pdf/pdfRuntime';
import { editTable, updatePane } from './state/actions';
import './theme/tokens.css';
import './theme/app.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Read-only hook for debugging and automated browser checks.
(window as unknown as { __notebook: unknown }).__notebook = { getState, openPdfDocuments: openDocumentCount, editTable, updatePane };
