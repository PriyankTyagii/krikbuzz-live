// A small "i" beside the score. The teams are real countries, so anyone who wonders can find
// out in one tap that the match is not.
import { useEffect, useId, useState } from 'react';
import { Icon } from './Icon.tsx';

export function DemoNote() {
  const [open, setOpen] = useState(false);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const close = (): void => setOpen(false);
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <span className="demo-note">
      <button
        type="button"
        aria-label="About this match"
        aria-expanded={open}
        aria-controls={id}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        <Icon name="info" />
      </button>
      <span id={id} role="status">
        {open && <span className="demo-note-text">Demo match. The players and score are made up.</span>}
      </span>
    </span>
  );
}
