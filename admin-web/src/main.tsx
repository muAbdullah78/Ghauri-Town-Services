import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

const root = createRoot(document.getElementById('root')!);

// Importing App pulls in supabase.ts, which throws if env vars are missing.
// We load it dynamically so a config error renders a helpful message instead of a blank screen.
import('./App')
  .then(({ App }) => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  })
  .catch((e: unknown) => {
    root.render(
      <div style={{ maxWidth: 560, margin: '80px auto', fontFamily: 'system-ui', padding: 24 }}>
        <h1 style={{ fontSize: 20, fontWeight: 700 }}>Configuration needed</h1>
        <p style={{ color: '#475569', marginTop: 8 }}>{(e as Error).message}</p>
      </div>,
    );
  });
