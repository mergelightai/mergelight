import { StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import '../index.css';
import Refunds from './Refunds';

// The build put this page's HTML in #root already (see prerender.ts), so React attaches to it.
hydrateRoot(
  document.getElementById('root')!,
  <StrictMode>
    <Refunds />
  </StrictMode>,
);
