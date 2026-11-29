import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './dashboard.css';
import Dashboard from './Dashboard';
import { keepWantedPlan } from './kit';

keepWantedPlan();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Dashboard />
  </StrictMode>,
);
