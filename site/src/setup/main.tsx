import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import './setup.css';
import Setup from './Setup';

// GitHub sends every sign-in back to this page, the one address the app knows. A sign-in that the
// dashboard started carries its own mark in the state, and is passed on there untouched. That goes
// for one the person cancelled too, which comes back with an error and no code.
const params = new URLSearchParams(window.location.search);
if (params.get('state')?.startsWith('dash.')) {
  window.location.replace(`/dashboard/${window.location.search}`);
} else {
  const root = document.getElementById('root')!;
  const page = (
    <StrictMode>
      <Setup />
    </StrictMode>
  );
  // The build put the plain first screen in #root (see prerender.ts). A visit with anything in the address, such as
  // a sign-in code back from GitHub, starts on another screen, so that one draws the page fresh instead.
  if (window.location.search) {
    root.replaceChildren();
    document.documentElement.removeAttribute('data-fresh');
    createRoot(root).render(page);
  } else {
    hydrateRoot(root, page);
  }
}
