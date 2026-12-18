// Renders the public pages to HTML at build time. prerender.ts puts the HTML into each built page, so search engines
// and AI tools read the whole text before any script runs, and the browser hydrates it (attaches React to the HTML).
import { StrictMode, type ComponentType } from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';
import Setup from './setup/Setup';
import Privacy from './privacy/Privacy';
import Terms from './terms/Terms';
import Refunds from './refunds/Refunds';

export { questions } from './sections/Questions';
export { prices } from './bills';

const pages: Record<string, ComponentType> = {
  '/': App,
  '/setup/': Setup,
  '/privacy/': Privacy,
  '/terms/': Terms,
  '/refunds/': Refunds,
};

export const routes = Object.keys(pages);

export function render(route: string): string {
  const Page = pages[route];
  if (!Page) throw new Error(`No page to prerender for ${route}`);
  return renderToString(
    <StrictMode>
      <Page />
    </StrictMode>,
  );
}
