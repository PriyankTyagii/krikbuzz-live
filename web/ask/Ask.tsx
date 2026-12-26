// Ask the match: a question box, a mic where the browser has one, and the answers so far.
import { useEffect, useRef, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import { ApiError, calls, type AskAnswer, type Review } from '../api.ts';
import { Icon } from '../Icon.tsx';
import { SeeMore } from '../SeeMore.tsx';

/** The browser's own speech recognition, which only some browsers have. */
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((event: { results: { 0: { 0: { transcript: string } } } }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

function recognitionMaker(): (new () => Recognition) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

type Entry = { id: number; question: string; answer: AskAnswer | null; problem: string | null };

const FALLBACK = ['Who is the top scorer?', 'What is the run rate?', 'Which was the best over?', 'How many extras?'];

export function Ask({
  matchId,
  onReview,
  readBalls,
}: {
  matchId: string;
  onReview(review: Review, balls?: Ball[]): void;
  readBalls(seqs: number[]): Ball[];
}) {
  const [question, setQuestion] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [limit, setLimit] = useState(2);
  const [asking, setAsking] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>(FALLBACK);
  const [listening, setListening] = useState(false);
  const recogniser = useRef<Recognition | null>(null);
  const nextId = useRef(1);

  // No mic button where the browser has no speech recognition, rather than a broken one.
  const Maker = recognitionMaker();

  useEffect(() => {
    calls
      .suggestions(matchId)
      .then((out) => setSuggestions(out.suggestions))
      .catch(() => {});
  }, [matchId]);

  async function ask(saying: string, options: { raw?: boolean; aloud?: boolean } = {}): Promise<void> {
    const asked = saying.trim();
    if (asked.length < 2 || asking) return;

    const id = nextId.current++;
    const put = (change: Partial<Entry>): void =>
      setEntries((held) => held.map((e) => (e.id === id ? { ...e, ...change } : e)));

    setEntries((held) => [{ id, question: asked, answer: null, problem: null }, ...held].slice(0, 12));
    setQuestion('');
    setAsking(true);
    try {
      const out = options.raw ? await calls.askRaw(matchId, asked) : await calls.ask(matchId, asked);
      put({ answer: out });
      if (options.aloud) speak(out.answer);
    } catch (err) {
      put({ problem: err instanceof ApiError ? err.message : 'No answer came back. Check your connection and ask again.' });
    } finally {
      setAsking(false);
    }
  }

  function listen(): void {
    if (!Maker) return;
    const hears = new Maker();
    recogniser.current = hears;
    hears.lang = 'en-IN'; // picks up Hinglish better than en-GB
    hears.continuous = false;
    hears.interimResults = false;
    hears.onresult = (event) => void ask(event.results[0][0].transcript, { aloud: true });
    hears.onerror = () => setListening(false);
    hears.onend = () => setListening(false);
    setListening(true);
    hears.start();
  }

  async function check(entry: Entry): Promise<void> {
    if (!entry.answer?.askId) return;
    try {
      const out = await calls.reviewAnswer(entry.answer.askId);
      onReview(out.review, readBalls(entry.answer.seqs));
    } catch {
      setEntries((held) => held.map((e) => (e.id === entry.id ? { ...e, problem: 'The check did not start. Try again.' } : e)));
    }
  }

  return (
    <section className="section ask" aria-labelledby="ask-title">
      <h2 id="ask-title">Ask about this match</h2>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <label htmlFor="question" className="visually-hidden">
          Your question
        </label>
        <input
          id="question"
          name="question"
          type="text"
          autoComplete="off"
          enterKeyHint="search"
          value={question}
          maxLength={300}
          placeholder={listening ? 'Listening…' : 'English, Hindi or Hinglish…'}
          onChange={(e) => setQuestion(e.target.value)}
        />
        {Maker && (
          <button
            type="button"
            className="button button-plain button-icon"
            aria-pressed={listening}
            aria-label={listening ? 'Stop listening' : 'Ask by voice'}
            onClick={() => (listening ? recogniser.current?.stop() : listen())}
          >
            <Icon name="mic" />
          </button>
        )}
        <button type="submit" className="button" disabled={asking}>
          Ask
        </button>
      </form>

      <div className="suggestions">
        {suggestions.map((s) => (
          <button key={s} type="button" disabled={asking} onClick={() => void ask(s)}>
            {s}
          </button>
        ))}
      </div>

      <ul className="answers" aria-live="polite">
        {entries.slice(0, limit).map((e) => (
          <li key={e.id}>
            <p className="asked">{e.question}</p>
            {!e.answer && !e.problem && <p className="quiet">Looking it up…</p>}
            {e.answer && <p className="answered">{e.answer.answer}</p>}
            {e.problem && <p className="error">{e.problem}</p>}
            {e.answer?.unchecked && <p className="quiet">This is the AI’s own guess, so it can be wrong.</p>}
            {e.answer?.askId && !e.answer.refused && (
              <p className="answer-actions">
                <button type="button" className="link" onClick={() => void check(e)}>
                  Double-check this
                </button>
                {!e.answer.unchecked && (
                  <button type="button" className="link" disabled={asking} onClick={() => void ask(e.question, { raw: true })}>
                    See the AI’s own guess
                  </button>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
      <SeeMore total={entries.length} shown={limit} page={2} onChange={setLimit} />
    </section>
  );
}

function speak(text: string): void {
  try {
    if (!('speechSynthesis' in window)) return;
    const said = new SpeechSynthesisUtterance(text);
    said.lang = 'en-IN';
    window.speechSynthesis.speak(said);
  } catch {
    /* speaking is a nicety, never a requirement */
  }
}
