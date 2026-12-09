import { useEffect, useState } from 'react';
import { CALC_DEBOUNCE_MS } from '@/lib/api/hooks';

/**
 * `text` once `current` has held for one calculator debounce, else the last
 * such text (issue 398). A dragged slider recalculates every `CALC_DEBOUNCE_MS`
 * and the slider already speaks its value, so a live headline queued one
 * announcement per step; this speaks once per result that has settled.
 */
export function useSettledText(text: string | null, current: boolean): string {
  const [settled, setSettled] = useState('');
  useEffect(() => {
    if (!current || text === null) return;
    const timer = setTimeout(() => setSettled(text), CALC_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, current]);
  return settled;
}

/**
 * A calculator result's headline for screen readers: a visually hidden polite
 * region, always rendered so it exists before its first text, whose text is
 * the headline of the result on screen once it is current (`useCalc`'s
 * `isCurrent`) and has stayed so for a beat. The visible headline updates with
 * every result and is not a live region.
 */
export function ResultStatus({ text, current }: { text: string | null; current: boolean }) {
  const settled = useSettledText(text, current);
  return (
    <div role="status" className="sr-only">
      {settled}
    </div>
  );
}
