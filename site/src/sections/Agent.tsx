import { useEffect, useRef, useState } from 'react';
import TextType from '../components/reactbits/TextType';
import SpotlightCard from '../components/reactbits/SpotlightCard';
import { CardHead, Check, Container, FRAME, PANEL, SectionHead } from '../ui';

const COMMAND = 'npx @mergelight/cli init';

const output = [
  'MCP server and skill added for Claude Code',
  'MCP server and skill added for Codex',
  'MCP server and skill added for Cursor',
  'MCP server and skill added for Antigravity',
];

const tools = [
  ['list_findings', 'Your agent gets each finding with its location, impact and smallest fix, grouped by what to fix, ask about or leave.'],
  ['list_findings · review', 'Your agent can tell whether a review is running and whether it covers the latest commit.'],
  ['mark_finding_handled · fixed', 'After a push, your agent marks the fix. The next review checks the code before changing the verdict.'],
  ['mark_finding_handled · wont_fix', 'Record a decision to leave a finding and explain why. The next review checks that the reason still holds.'],
];

export default function Agent() {
  const [typed, setTyped] = useState(false);
  const term = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = term.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      t = setTimeout(() => setTyped(true), 400 + COMMAND.length * 60 + 350);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => { io.disconnect(); if (t) clearTimeout(t); };
  }, []);
  return (
    <section id="agent" className="relative border-t border-line py-28 sm:py-36">
      <Container>
        <SectionHead
          eyebrow="Coding agents"
          title="Send the findings straight to your coding agent."
          lead="Connect Claude Code, Codex, Cursor or Antigravity with one command. Ask your agent to fix bugs and run your tests without copying comments out of GitHub."
        />

        <div className="mt-14 grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
          <div ref={term} className={`flex min-w-0 flex-col ${FRAME}`}>
            <CardHead>
              <span className="size-2.5 rounded-full bg-track-strong" />
              <span className="size-2.5 rounded-full bg-track-strong" />
              <span className="size-2.5 rounded-full bg-track-strong" />
              <span className="ml-2 font-mono text-xs font-normal text-ink-4">~/your-repo</span>
            </CardHead>
            <div className={`min-h-[260px] min-w-0 flex-1 break-words p-4 font-mono text-[13.5px] leading-7 sm:p-6 sm:text-sm ${PANEL}`}>
              <div className="flex gap-2">
                <span className="text-ink-4">$</span>
                <TextType
                  text={COMMAND}
                  typingSpeed={60}
                  initialDelay={400}
                  loop={false}
                  startOnVisible
                  showCursor={!typed}
                  cursorCharacter="▍"
                  cursorClassName="text-action"
                  className="text-ink"
                />
              </div>
              <div className={`mt-3 space-y-1 transition-opacity duration-700 ${typed ? 'opacity-100' : 'opacity-0'}`}>
                {output.map((line, i) => (
                  <p key={line} className="flex items-center gap-2 text-ink-3" style={{ transitionDelay: `${i * 120}ms` }}>
                    <Check className="size-4 text-safe" /> {line}
                  </p>
                ))}
                <p className="pt-3 text-ink-3">“Handle the Mergelight findings on this PR.”</p>
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {tools.map(([name, desc]) => (
              <SpotlightCard key={name} spotlightColor="rgba(143, 171, 246, 0.14)" className="rounded-[14px] p-6">
                <p className="break-words font-mono text-[13px] text-ink">{name}</p>
                <p className="mt-2.5 text-[15px] leading-relaxed text-ink-3">{desc}</p>
              </SpotlightCard>
            ))}
          </div>
        </div>

        <p className="mt-10 max-w-3xl text-lg leading-relaxed text-ink-3">
          The local MCP server reads findings without calling a model. The included skill tells your agent when to fix an issue and when to ask you. <a href="/docs/agents/" className="text-action hover:underline">Connect your agent</a>
        </p>
      </Container>
    </section>
  );
}
