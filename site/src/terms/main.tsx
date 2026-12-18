import { StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import '../index.css';
import Terms from './Terms';

// The build put this page's HTML in #root already (see prerender.ts), so React attaches to it.
hydrateRoot(
  document.getElementById('root')!,
  <StrictMode>
    <Terms />
  </StrictMode>,
);
