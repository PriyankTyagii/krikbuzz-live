// Ask the match: a question box with a mic, four suggestions, "Let the AI add it up",
// and a Review button on every answer.
import { useEffect, useRef, useState } from 'react';
import type { Ball } from '#shared/types.ts';
import { ApiError, calls, type AskAnswer, type Review } from '../api.ts';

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
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const recogniser = useRef<Recognition | null>(null);

  // The mic is hidden where the browser has no speech recognition, rather than
  // shown and broken.
  const canListen = recognitionMaker() !== null;

  useEffect(() => {
    calls
      .suggestions(matchId)
      .then((out) => setSuggestions(out.suggestions))
      .catch(() =>
        setSuggestions(['Who is the top scorer?', 'What is the run rate?', 'How many extras?', 'Which was the best over?']),
      );
  }, [matchId]);

  async function ask(saying: string, raw = false): Promise<void> {
    const asked = saying.trim();
    if (asked.length < 2) return;

    setAsking(true);
    setProblem(null);
    setAnswer(null);

    try {
      const out = raw ? await calls.askRaw(matchId, asked) : await calls.ask(matchId, asked);
      setAnswer(out);
      // Reading the answer aloud only makes sense if the fan asked by voice.
      if (listening) speak(out.answer);
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : 'Ask is resting. The scorecard has the numbers.');
    } finally {
      setAsking(false);
      setListening(false);
    }
  }

  function listen(): void {
    const Maker = recognitionMaker();
    if (!Maker) return;

    const recogniser_ = new Maker();
    recogniser.current = recogniser_;
    recogniser_.lang = 'en-IN'; // picks up Hinglish better than en-GB
    recogniser_.continuous = false;
    recogniser_.interimResults = false;

    recogniser_.onresult = (event) => {
      const said = event.results[0][0].transcript;
      setQuestion(said);
      void ask(said);
    };
    recogniser_.onerror = () => setListening(false);
    recogniser_.onend = () => setListening(false);

    setListening(true);
    recogniser_.start();
  }

  return (
    <div className="stack">
      <section className="card" aria-label="Ask the match">
        <h2 className="panel-title" style={{ marginTop: 0 }}>
          Ask the match
        </h2>
        <p className="quiet" style={{ marginTop: 0 }}>
          Answered from the stored balls. English, Hindi or Hinglish.
        </p>

        <div className="composer">
          <label htmlFor="question" className="visually-hidden">
            Your question
          </label>
          <input
            id="question"
            type="text"
            value={question}
            maxLength={300}
            placeholder="Who is the top scorer?"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !asking) void ask(question);
            }}
          />
          {canListen && (
            <button
              type="button"
              className="button button-quiet"
              aria-pressed={listening}
              aria-label={listening ? 'Listening, tap to stop' : 'Ask by voice'}
              onClick={() => (listening ? recogniser.current?.stop() : listen())}
            >
              {listening ? 'Listening' : 'Mic'}
            </button>
          )}
          <button type="button" className="button" disabled={asking || question.trim().length < 2} onClick={() => void ask(question)}>
            Ask
          </button>
        </div>

        {!answer && !asking && (
          <div className="suggestions">
            {suggestions.map((s) => (
              <button key={s} type="button" className="suggestion" onClick={() => { setQuestion(s); void ask(s); }}>
                {s}
              </button>
            ))}
          </div>
        )}

        {asking && <div className="skeleton skeleton-row" style={{ marginTop: 12 }} />}
        {problem && <p className="problem">{problem}</p>}

        {answer && (
          <div className={`answer${answer.unchecked ? ' answer-unchecked' : ''}`}>
            {answer.unchecked && <p style={{ margin: '0 0 8px' }}><span className="badge">Unchecked</span></p>}
            <p style={{ margin: 0 }}>{answer.answer}</p>

            <p className="quiet" style={{ fontSize: 13, margin: '8px 0 0' }}>
              As of ball {answer.asOf}
              {answer.seqs.length > 0 && ` · ${answer.seqs.length} deliveries behind it`}
            </p>

            {answer.askId && (
              <button
                type="button"
                className="button"
                style={{ marginTop: 10 }}
                onClick={() => {
                  void calls
                    .reviewAnswer(answer.askId!)
                    .then((out) => onReview(out.review, readBalls(answer.seqs)))
                    .catch(() => setProblem('The review could not be started.'));
                }}
              >
                Review this answer
              </button>
            )}
          </div>
        )}

        <p style={{ marginBottom: 0 }}>
          <button
            type="button"
            className="link-button"
            disabled={asking || question.trim().length < 2}
            onClick={() => void ask(question, true)}
          >
            Let the AI add it up instead
          </button>
        </p>
        <p className="quiet" style={{ fontSize: 13, margin: 0 }}>
          That hands the model the balls and lets it do the arithmetic. It is sometimes wrong, which is
          what the Third Umpire is for.
        </p>
      </section>
    </div>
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
