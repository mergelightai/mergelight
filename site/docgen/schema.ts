// Structured data (JSON-LD, schema.org) for the site's pages, so search engines and AI tools read what Mergelight is,
// what it costs and what the docs pages are without guessing from the layout.
// Plain Node: no imports but pages.ts and only erasable types, so the build scripts and unit tests load it as it is.
import { REPO, SITE } from './pages.ts';

type Thing = Record<string, unknown>;

const ORG_ID = `${SITE}/#organization`;
const SITE_ID = `${SITE}/#website`;
const APP_ID = `${SITE}/#software`;
const EMAIL = 'hello@mergelight.dev';

/** The description the landing page gives in its meta tags. */
export const SUMMARY =
  'Mergelight reviews GitHub pull requests in your own GitHub Actions with a Claude, ChatGPT or Google AI (Antigravity) plan, or an API key. Start free, check findings with a second AI and share review rules across your team.';

export function organization(): Thing {
  return {
    '@type': 'Organization',
    '@id': ORG_ID,
    name: 'Mergelight',
    url: `${SITE}/`,
    logo: `${SITE}/logo.png`,
    email: EMAIL,
    sameAs: [REPO],
  };
}

export function website(): Thing {
  return { '@type': 'WebSite', '@id': SITE_ID, name: 'Mergelight', url: `${SITE}/`, publisher: { '@id': ORG_ID }, inLanguage: 'en' };
}

/** One offer per plan. Prices are USD per developer per month, before tax. */
export function softwareApplication(prices: Record<string, number>): Thing {
  return {
    '@type': 'SoftwareApplication',
    '@id': APP_ID,
    name: 'Mergelight',
    url: `${SITE}/`,
    description: SUMMARY,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'GitHub Actions',
    publisher: { '@id': ORG_ID },
    offers: Object.entries(prices).map(([name, price]) => ({
      '@type': 'Offer',
      name,
      price: price.toFixed(2),
      priceCurrency: 'USD',
      url: `${SITE}/#pricing`,
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        price: price.toFixed(2),
        priceCurrency: 'USD',
        unitText: 'per developer per month',
        valueAddedTaxIncluded: false,
      },
    })),
  };
}

export function faqPage(questions: { question: string; answer: string }[]): Thing {
  return {
    '@type': 'FAQPage',
    '@id': `${SITE}/#faq`,
    mainEntity: questions.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };
}

/** The trail from the home page to a page, each step a name and a path such as `/docs/`. */
export function breadcrumbs(trail: { name: string; path: string }[]): Thing {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: trail.map(({ name, path }, i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE}${path}` })),
  };
}

export function techArticle({ title, description, path }: { title: string; description: string; path: string }): Thing {
  return {
    '@type': 'TechArticle',
    headline: title,
    description,
    url: `${SITE}${path}`,
    mainEntityOfPage: `${SITE}${path}`,
    inLanguage: 'en',
    author: { '@id': ORG_ID, '@type': 'Organization', name: 'Mergelight' },
    publisher: { '@id': ORG_ID },
    isPartOf: { '@id': SITE_ID },
    about: { '@id': APP_ID },
  };
}

/** The landing page's structured data. */
export function homeSchema(prices: Record<string, number>, questions: { question: string; answer: string }[]): Thing[] {
  return [organization(), website(), softwareApplication(prices), faqPage(questions)];
}

/**
 * A `<script type="application/ld+json">` tag with the things as one graph. `<` is escaped, so no text in it can
 * close the tag early.
 */
export function jsonLdScript(things: Thing[]): string {
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': things }).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}
