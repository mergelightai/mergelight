import { Button } from '../components/ui/button';
import { CheckIcon, XIcon } from '../lib/icons';
import styles from './ReviewLights.module.css';

export const verdicts = {
  red: 'Blocked',
  amber: 'Needs a human',
  green: 'Safe to merge',
};

export type Light = keyof typeof verdicts;

const lights = [
  { color: 'red', symbol: <XIcon className="size-3/5" strokeWidth={2.2} /> },
  { color: 'amber', symbol: <span className="text-[55cqw] leading-none font-[645]">?</span> },
  { color: 'green', symbol: <CheckIcon className="size-3/5" strokeWidth={2.4} /> },
] as const;

export default function ReviewLights({ value, onChange }: { value: Light; onChange: (light: Light) => void }) {
  return (
    <div className={styles.tower}>
      <div role="group" aria-label="Choose a review verdict" className={styles.housing}>
        {lights.map(({ color, symbol }) => (
          <Button
            key={color}
            variant="ghost"
            data-light={color}
            aria-label={verdicts[color]}
            aria-pressed={value === color}
            onClick={() => onChange(color)}
            className="aspect-square h-auto w-full rounded-full border-0 p-0 hover:bg-transparent focus-visible:ring-action"
          >
            <span className={styles.rim} aria-hidden="true">
              <span className={styles.lens}>{symbol}</span>
            </span>
          </Button>
        ))}
        {[0, 1, 2, 3].map((i) => (
          <i key={i} aria-hidden="true" />
        ))}
      </div>
    </div>
  );
}
