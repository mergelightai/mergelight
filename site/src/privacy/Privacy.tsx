import { GITHUB } from '../links';
import { LegalPage, List, P, linkClass, mail, type Section } from '../legal/Legal';

// Every sentence here must stay true to the code. When a change touches what the token server,
// the server, the Action or the pages send or keep, change this page in the same pull request.
const UPDATED = 'December 14, 2026';

const SECTIONS: Section[] = [
  {
    id: 'who',
    title: 'Who we are',
    body: (
      <>
        <P>Mergelight decides how the data on this page is used. Under the EU's General Data Protection Regulation (GDPR), that makes Mergelight the data controller.</P>
        <P>Write to {mail} with any question about this page or your data.</P>
      </>
    ),
  },
  {
    id: 'short',
    title: 'The short version',
    body: (
      <List
        items={[
          'Your code, your diffs and your AI login never reach Mergelight.',
          'Reviews run in your own GitHub Actions runner, and talk to OpenAI, Anthropic or Google directly, under your own account.',
          'This website uses Google Analytics to measure visits and page views. No ads.',
          'We only keep data for an organization that uses the Mergelight dashboard. The list of what we keep is below.',
          'We never sell data, and we never use it to train AI.',
        ]}
      />
    ),
  },
  {
    id: 'never',
    title: 'What never reaches us',
    body: (
      <List
        items={[
          'Your source code and your diffs.',
          'Your Claude, ChatGPT or Google AI login, and every other secret in your repository.',
          <>The titles and text of your pull requests, and what the AI writes about your code. The one exception is a finding your team declines with a reason, when your organization uses the dashboard (see <a href="#dashboard" className={linkClass}>The dashboard</a>).</>,
        ]}
      />
    ),
  },
  {
    id: 'action',
    title: 'Reviews in GitHub Actions',
    body: (
      <>
        <List
          items={[
            'The Mergelight Action runs in your own GitHub Actions runner. There, Codex, Claude Code or Antigravity sends your code to OpenAI, Anthropic or Google under your account and their terms. We are not part of that.',
            <>So that reviews can post as the Mergelight AI app, each run asks our token server for a GitHub token. To prove where it runs, the run sends a pass that GitHub signs (an OIDC token). The pass names the repository, its owner, the GitHub account that started the run, the branch, the commit, the event, the workflow and the run, with GitHub's numeric ids for the account, the repository and its owner.</>,
            'The token server checks the pass, asks GitHub for a short-lived token for that one repository, and sends it back to the run. It keeps nothing: it has no database and writes no files, its logs hold only the names of errors, and it does not read IP addresses.',
            'To keep your ChatGPT or Claude login fresh, the run saves it to your own repository secrets. An Antigravity login you save yourself, and the run doesn\'t save it back. For that, it first asks our token server for a short-lived token that can write your repository\'s secrets, with the same signed pass. A scheduled job in your repository does the same every few days. The login itself goes from your runner to GitHub, never to us.',
            'After you connect a ChatGPT login, the Action posts part of the account\'s email address on the pull request, so your team can see whose plan pays for reviews. That comment lives on GitHub, not with us.',
            <>When your organization uses the dashboard, the Action's <code className="font-mono text-[0.92em] text-ink">server</code> input is set. Then each run also sends a pass that GitHub signs to our dashboard server, with the review's numbers and the findings your team declined (see <a href="#dashboard" className={linkClass}>The dashboard</a>).</>,
            <>You can leave us out: set the Action's <code className="font-mono text-[0.92em] text-ink">token-server</code> and <code className="font-mono text-[0.92em] text-ink">server</code> inputs to empty in every Mergelight workflow in your repository, including the ones that refresh the login and approve pull requests. Reviews then post as github-actions[bot], and nothing at all reaches us.</>,
          ]}
        />
      </>
    ),
  },
  {
    id: 'setup',
    title: 'The setup page',
    body: (
      <List
        items={[
          'You sign in with GitHub. Your browser sends GitHub\'s sign-in code to our token server, which trades it for your GitHub token and hands that back to your browser. The token server does not keep it.',
          'To check if the Mergelight AI app is on the repository you picked, the page sends your GitHub token and the repository\'s name to our token server. It asks GitHub, answers, and keeps neither.',
          'Your browser then talks to GitHub directly to add the workflow file and open the pull request. Your GitHub token stays in the page\'s memory, and is gone when you close the tab.',
          'The page keeps the repository you picked and the sign-in state in your browser\'s session storage. The browser deletes it when you close the tab.',
          'When you sign in to Claude, the page puts the sign-in code in your repository as a hidden git reference, so the run can pick it up. Anyone who can read the repository can see it. The page removes the reference after 60 seconds. If you close the tab before that, or removing it fails, it stays until your next Claude sign-in for that repository. Even after that, GitHub can keep the code itself for a while, because GitHub has no way to delete it at once. The code works only once, and only for a short time.',
          'When the page opens, it calls our token server once to wake it up. That call carries no data about you.',
        ]}
      />
    ),
  },
  {
    id: 'dashboard',
    title: 'The dashboard',
    body: (
      <>
        <P>We only keep the data below for an organization that uses the dashboard. Today we turn it on for an organization on request.</P>
        <List
          items={[
            'The names and GitHub ids of the organization and its repositories.',
            'Numbers for each review: the run, the pull request number, the commit, the result (green, yellow or red), the number of findings, which AI and model reviewed, how long it took and how many lines changed. No names and no text.',
            'Decisions: when someone declines a finding with a reason, we keep the finding\'s title, file and lines, the reason, the pull request, the time, and the GitHub username of the person who declined it. Later reviews use this so they do not raise the same thing again.',
            'Rules, checks and skills that your team writes on the dashboard: their name and text, the files they cover, and the GitHub username and account id of who added them. For a skill folder picked from a repository, we keep its path instead of any text.',
            'A log of changes: who added or deleted a rule, check or skill, forgot a decision or changed the plan, with their GitHub username and account id, when, and what changed. For a rule or check, this includes its text. For a skill, its name and description, or its path.',
            'For an organization that has ever had a paid plan: the plan, the number of developers, the state of the subscription, when the paid month ends, and Paddle\'s ids for the customer and the subscription. Never a card or an address: Paddle holds those.',
          ]}
        />
        <P>
          You sign in to the dashboard with GitHub. As on the setup page, your browser trades GitHub's sign-in code for your GitHub token through our
          token server, which keeps nothing. The dashboard server uses your GitHub token once, to learn your username and which organizations and
          repositories you can see, and then drops it. Your session is a random key that works for 15 minutes. Our server keeps it in memory, and clears an old one at the next sign-in or when the server restarts. Your browser keeps
          in session storage, until you close the tab: the key, your GitHub username and account id, your list of organizations, what you last
          picked, and drafts of what you type into the dashboard's forms.
        </P>
        <P>
          The dashboard sets one cookie, <code className="font-mono text-[0.92em] text-ink">sidebar_state</code>, which remembers for 7 days whether the
          menu is open. Profile pictures load from GitHub.
        </P>
      </>
    ),
  },
  {
    id: 'keep',
    title: 'How long we keep it',
    body: (
      <List
        items={[
          'A decision that no review has used for 90 days is deleted on its own. A repository keeps 500 decisions at most.',
          'Forget on the dashboard deletes a decision\'s title and reason at once. A marker without text stays: the finding\'s id, its line and the pull request.',
          'A rule, check or skill you delete stops being used at once. The log of changes keeps the text of a deleted rule or check, and the name and description of a deleted skill, until your organization\'s data is deleted.',
          'Everything else stays until your organization deletes it.',
          'An owner of the organization can delete all of its data on the dashboard, under Settings. It is deleted at once, the log of changes too, and the dashboard turns off. The record of a paid plan stays, as it is about what the organization pays for. An organization that pays keeps its plan, and its dashboard stays on, empty, until an owner cancels the plan.',
          <>Where the dashboard says to write to us instead, or if you prefer, write to {mail}. We check on GitHub that you own the organization, and delete everything within one month.</>,
        ]}
      />
    ),
  },
  {
    id: 'where',
    title: 'Where the data is, and who helps us',
    body: (
      <>
        <List
          items={[
            'Render runs our token server, the dashboard server and its database, in the United States.',
            'GitHub hosts this website (GitHub Pages), the sign-in and the Mergelight apps, in the United States. GitHub can log visits to this website, under GitHub\'s own privacy statement.',
            'Like any host, Render can log the requests that reach our servers, under its own terms. We do not use those logs to track anyone.',
            'Paddle sells the paid plans, as our reseller. When an owner buys, the checkout sends Paddle the organization\'s GitHub name and id with the order, and Paddle collects the payment details itself, under its own privacy policy.',
            'Google Analytics measures visits and page views on this website, under Google\'s privacy policy. We use no other services for your data: no error tracking and no ad networks. Fonts are served from this website.',
          ]}
        />
        <P>Data about people in the EU is sent to the United States. For that, we rely on the safeguards in GitHub's, Render's and Google's data protection terms.</P>
      </>
    ),
  },
  {
    id: 'why',
    title: 'Why we may use it',
    body: (
      <List
        items={[
          'To run the parts of Mergelight that you or your organization turned on. Under the GDPR, that is a contract (Article 6(1)(b)).',
          'To keep Mergelight safe and to see who changed what, which is why we keep the log of changes. That is our legitimate interest (Article 6(1)(f)).',
        ]}
      />
    ),
  },
  {
    id: 'rights',
    title: 'Your rights',
    body: (
      <>
        <P>
          You can ask to see the data we have about you, and to correct it, delete it, limit how we use it, object to how we use it, or get a copy of it.
          Write to {mail}, and we answer within one month.
        </P>
        <P>
          Your GitHub username and account id can be in your organization's decisions, rules, checks, skills and log of changes. If you ask, we
          delete them or replace them with a placeholder in decisions, rules, checks and skills. The log of changes cannot be edited, so they stay
          there until your organization's data is deleted.
        </P>
        <P>You can also complain to the data protection authority where you live or work.</P>
      </>
    ),
  },
  {
    id: 'changes',
    title: 'Changes to this page',
    body: (
      <P>
        We update this page when Mergelight changes what it sends or keeps. The date at the top shows the last change, and every earlier version is in{' '}
        <a href={`${GITHUB}/commits/main/site/src/privacy/Privacy.tsx`} className={linkClass}>
          the history on GitHub
        </a>
        .
      </P>
    ),
  },
];

export default function Privacy() {
  return (
    <LegalPage
      title="Privacy policy"
      updated={UPDATED}
      intro="Mergelight is AI code review that runs in your own GitHub Actions, on the Claude, ChatGPT or Google AI plan you already pay for. This page says what data reaches us, what we keep, for how long, and what we never see."
      sections={SECTIONS}
    />
  );
}
