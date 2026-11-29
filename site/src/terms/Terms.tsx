import { GITHUB } from '../links';
import { LegalPage, List, P, linkClass, mail, type Section } from '../legal/Legal';

// Keep this page true to the product: plans, prices and who sells them. When the pricing section,
// the refund policy or the payment flow changes, change this page in the same pull request.
const UPDATED = 'November 29, 2026';

const link = (href: string, text: string) => (
  <a href={href} className={linkClass}>
    {text}
  </a>
);

const SECTIONS: Section[] = [
  {
    id: 'who',
    title: 'Who we are',
    body: (
      <>
        <P>Mergelight is the code review service on mergelight.dev: the GitHub Action, the CLI, the Mergelight AI app on GitHub, the dashboard and this website.</P>
        <P>Write to {mail} with any question about these terms.</P>
      </>
    ),
  },
  {
    id: 'agree',
    title: 'Agreeing to these terms',
    body: (
      <P>
        By using Mergelight, you agree to these terms. If you use Mergelight for an organization, you agree to them for that organization, and you
        confirm that you may do so.
      </P>
    ),
  },
  {
    id: 'plans',
    title: 'Plans and prices',
    body: (
      <>
        <List
          items={[
            'Free: reviews in your own GitHub Actions, the CLI, the Mergelight AI app, the MCP server and the agent skill. Free has no time limit.',
            'Light and Pro: the prices per developer a month are on the pricing section of this website. Light is free for public repositories. An owner turns it on with "Turn on for free" on the dashboard; reviews of private and internal repositories then need a paid plan to use the dashboard.',
            'You pick how many developers you pay for when you buy, and you can change the number at any time.',
            'A paid plan renews each month until you cancel it. When you cancel, the plan stays on until the end of the month you paid for.',
            'We tell paying customers at least 30 days before a price changes. The new price applies from the next month after that.',
          ]}
        />
        <P>An owner buys a plan on the dashboard: while the dashboard is off for an organization, the plan picker is on its first screen, and once it is on, plans are changed or cancelled on its Settings page. Prices are before tax: Paddle adds the sales tax or VAT that applies where you are.</P>
      </>
    ),
  },
  {
    id: 'reseller',
    title: 'Who sells the paid plans',
    body: (
      <>
        <P>
          Our order process is conducted by our online reseller Paddle.com. Paddle.com is the Merchant of Record for all our orders. Paddle takes
          the payment, adds the right sales tax or VAT, sends the invoice and handles refunds.
        </P>
        <P>
          Paddle's own buyer terms also apply to a purchase. Our {link('/refunds/', 'refund policy')} says when you get your money back.
        </P>
      </>
    ),
  },
  {
    id: 'your-plan',
    title: 'Your AI plan and your code',
    body: (
      <List
        items={[
          'Reviews run in your own GitHub Actions runner, or on your own computer when you use the CLI. Jobs run in your GitHub Actions runner. They use your own Claude or ChatGPT plan, or your own API key. You need your own plan or key, and you must follow the terms of your AI provider and of GitHub.',
          "The usage and cost of your AI plan or key are yours. Mergelight doesn't pay for them and doesn't control them.",
          <>Your code stays yours. The {link('/privacy/', 'privacy policy')} says what reaches us and what never does.</>,
        ]}
      />
    ),
  },
  {
    id: 'use',
    title: 'Fair use',
    body: (
      <>
        <P>Don't use Mergelight to:</P>
        <List
          items={[
            'break the law, or harm other people or their systems',
            'attack, overload or probe the Mergelight server, the token server or the Mergelight AI app',
            "get around a plan's limits, or use paid features without a paid plan, unless we give them to you at no cost",
            'sell or give access to the dashboard, the server or the Mergelight AI app to others without our written OK',
          ]}
        />
        <P>
          The source code of the Action and the CLI is under the license in{' '}
          {link(GITHUB, 'its GitHub repository')}. That license, not these terms, says what you may do with the code.
        </P>
      </>
    ),
  },
  {
    id: 'ai',
    title: 'AI reviews can be wrong',
    body: (
      <P>
        Reviews and jobs come from AI models. They can be wrong, and they can miss problems. A review is advice, not a guarantee: you decide what to
        merge.
      </P>
    ),
  },
  {
    id: 'service',
    title: 'Keeping the service running',
    body: (
      <P>
        We work to keep Mergelight up, but we can't promise it never stops. We may change or remove features. If we remove a paid feature, you can
        cancel and get back what you paid for the rest of that month.
      </P>
    ),
  },
  {
    id: 'liability',
    title: 'Liability',
    body: (
      <>
        <P>
          Mergelight is provided as it is. As far as the law allows, we are not liable for indirect loss, such as lost profit or lost data, and our
          total liability is at most what you paid for Mergelight in the 12 months before the claim.
        </P>
        <P>Nothing in these terms limits a liability that the law doesn't let us limit, or takes away your rights as a consumer.</P>
      </>
    ),
  },
  {
    id: 'ending',
    title: 'Ending',
    body: (
      <>
        <P>
          You can stop at any time: cancel a paid plan, remove every Mergelight workflow file (the mergelight*.yml files in .github/workflows)
          and uninstall the Mergelight AI app, and the Mergelight Setup app if you installed it (setup through the setup page installs both,
          and Setup can still change code and workflows). To delete your organization's data, an owner can use the dashboard's Settings page before
          uninstalling the Mergelight AI app, which the dashboard signs in with. If that page refuses, or the app is already gone, write to {mail} and we delete it.
        </P>
        <P>
          Deleting your organization's data doesn't cancel a paid plan: the plan keeps running, and the dashboard stays on, empty. An owner
          cancels on the dashboard's Settings page, under Billing, with "Invoices, card and cancel", which opens Paddle's page for the plan. Cancel
          before you uninstall the Mergelight AI app; after that, use the link in Paddle's receipt, or write to {mail}.
          When a plan ends, your organization's data stays until an owner deletes it, and a plan bought again finds it.
        </P>
        <P>
          We can stop an account that breaks these terms. We tell you why, unless the law doesn't let us. If we stop a paid account that didn't
          break these terms, you get back what you paid for the rest of that month.
        </P>
      </>
    ),
  },
  {
    id: 'changes',
    title: 'Changes to these terms',
    body: (
      <P>
        We tell paying customers at least 30 days before a change that matters to them. The date at the top shows the last change, and every
        earlier version is in{' '}
        <a href={`${GITHUB}/commits/main/site/src/terms/Terms.tsx`} className={linkClass}>
          the history on GitHub
        </a>
        .
      </P>
    ),
  },
];

export default function Terms() {
  return (
    <LegalPage
      title="Terms of service"
      updated={UPDATED}
      intro="These terms are the agreement between you and Mergelight. They say what you get on each plan, who sells the paid plans, and what we each promise."
      sections={SECTIONS}
    />
  );
}
