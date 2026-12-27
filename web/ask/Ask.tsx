// Ask the match: a question box, a mic where the browser has one, and the answers so far.
import { useEffect, useRef, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import { ApiError, calls, type AskAnswer, type Review } from '../api.ts';
import { Icon } from '../Icon.tsx';

/** The browser's own speech recognition, which only some browsers have. */
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((event: { results: { 0: { 0: { transcript: string } } } }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
};

function recognitionMaker(): (new () => Recognition) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

type Entry = { id: number; question: string; raw: boolean; answer: AskAnswer | null; problem: string | null };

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
  const [showEarlier, setShowEarlier] = useState(false);
  const [asking, setAsking] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>(FALLBACK);
  const [listening, setListening] = useState(false);
  const [micProblem, setMicProblem] = useState<string | null>(null);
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

    // Asking again replaces the old answer, so the list never repeats itself.
    const raw = options.raw ?? false;
    setEntries((held) =>
      [{ id, question: asked, raw, answer: null, problem: null }, ...held.filter((e) => e.question !== asked || e.raw !== raw)].slice(0, 12),
    );
    setShowEarlier(false);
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
    hears.onend = () => setListening(false);
    hears.onerror = ({ error }) => {
      setListening(false);
      if (error === 'aborted') return;
      setMicProblem(
        error === 'not-allowed'
          ? 'The microphone is blocked. Allow it in your browser settings, or type your question.'
          : error === 'no-speech'
            ? 'I didn’t hear anything. Tap the microphone and try again.'
            : 'Voice isn’t working just now. You can type your question instead.',
      );
    };
    setMicProblem(null);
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

  const answerTo = (e: Entry) => (
    <div key={e.id} className="answer">
      <p className="asked">{e.raw ? `AI’s own guess: ${e.question}` : e.question}</p>
      {!e.answer && !e.problem && <p className="answered">Looking it up…</p>}
      {e.answer && <p className="answered">{e.answer.answer}</p>}
      {e.problem && <p className="error">{e.problem}</p>}
      {e.answer?.unchecked && <p className="quiet">The AI answered this alone, so it can be wrong.</p>}
      {e.answer?.askId && !e.answer.refused && (
        <p className="answer-actions">
          <button type="button" onClick={() => void check(e)}>
            Double-check
          </button>
          {!e.raw && (
            <button type="button" disabled={asking} onClick={() => void ask(e.question, { raw: true })}>
              Compare with AI
            </button>
          )}
        </p>
      )}
    </div>
  );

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

      {micProblem && (
        <p className="error" role="alert">
          {micProblem}
        </p>
      )}

      <div aria-live="polite">{entries[0] && answerTo(entries[0])}</div>

      <div className="suggestions" role="group" aria-label="Try asking">
        {suggestions.map((s) => (
          <button key={s} type="button" disabled={asking} onClick={() => void ask(s)}>
            {s}
          </button>
        ))}
      </div>

      {entries.length > 1 && (
        <>
          <button type="button" className="link" aria-expanded={showEarlier} onClick={() => setShowEarlier(!showEarlier)}>
            {showEarlier ? 'Hide earlier answers' : `Earlier answers (${entries.length - 1})`}
          </button>
          {showEarlier && entries.slice(1).map((e) => answerTo(e))}
        </>
      )}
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
