// Fan chat, and the one review per innings for a blocked message.
import { useEffect, useRef, useState } from 'react';
import { ApiError, calls, type ChatMessage, type Review } from '../api.ts';
import type { Live } from '../useLive.ts';

type Blocked = { messageId: number; text: string; message: string; reviewsLeft: number };

export function Chat({
  matchId,
  live,
  signedIn,
  onNeedAccount,
  onReview,
}: {
  matchId: string;
  live: Live;
  signedIn: boolean;
  onNeedAccount(): void;
  onReview(review: Review): void;
}) {
  const [history, setHistory] = useState<ChatMessage[] | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    calls
      .chat(matchId)
      .then((out) => setHistory(out.messages))
      .catch(() => setHistory([]));
  }, [matchId]);

  // The socket pushes new messages every 300 ms; merge them with what we loaded.
  const messages = mergeById(history ?? [], live.chat);

  useEffect(() => {
    const node = list.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages.length]);

  async function send(): Promise<void> {
    const saying = text.trim();
    if (!saying) return;
    if (!signedIn) {
      onNeedAccount();
      return;
    }

    setSending(true);
    setProblem(null);
    setBlocked(null);

    try {
      const out = await calls.say(matchId, saying);
      setHistory((held) => mergeById(held ?? [], [out.message]));
      setText('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        // Nobody else saw it. The fan can send it to the Third Umpire.
        const body = err as ApiError & { messageId?: number };
        setBlocked({
          messageId: Number((body as unknown as { messageId?: number }).messageId ?? 0),
          text: saying,
          message: err.message,
          reviewsLeft: 1,
        });
      } else if (err instanceof ApiError && err.status === 429) {
        setProblem(err.message);
      } else {
        setProblem('Message not sent. Try again.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="stack">
      <section className="card" aria-label="Fan chat">
        <h2 className="panel-title" style={{ marginTop: 0 }}>
          Chat
        </h2>

        {history === null ? (
          <>
            <div className="skeleton skeleton-row" />
            <div className="skeleton skeleton-row" />
          </>
        ) : messages.length === 0 ? (
          <p className="empty">No messages yet. What did you make of that last ball?</p>
        ) : (
          <ul className="messages" ref={list}>
            {messages.map((m) => (
              <li key={m.id}>
                <span className="who">{m.name}</span>{' '}
                <span className="quiet" style={{ fontSize: 12 }}>
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                <div>{m.text}</div>
              </li>
            ))}
          </ul>
        )}

        <div className="composer">
          <label htmlFor="say" className="visually-hidden">
            Your message
          </label>
          <input
            id="say"
            type="text"
            value={text}
            maxLength={280}
            placeholder={signedIn ? 'Say something about that ball' : 'Sign in to join the chat'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !sending) void send();
            }}
          />
          <button type="button" className="button" disabled={sending || text.trim().length === 0} onClick={() => void send()}>
            Send
          </button>
        </div>
        <p className="quiet" style={{ fontSize: 13, margin: '6px 0 0' }}>
          {text.length}/280 &middot; five messages every ten seconds
        </p>

        {problem && <p className="problem">{problem}</p>}

        {blocked && (
          <div className="problem" style={{ marginTop: 10 }}>
            <p style={{ marginTop: 0 }}>{blocked.message}</p>
            <button
              type="button"
              className="button"
              onClick={() => {
                void calls
                  .reviewChat(blocked.messageId)
                  .then((out) => {
                    onReview(out.review);
                    if (out.review.decision === 'overturned') setText('');
                    setBlocked(null);
                  })
                  .catch(() => setProblem('The review could not be started.'));
              }}
            >
              Send it to the Third Umpire
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

/** The socket and the history overlap, so merge on id rather than appending blindly. */
function mergeById(a: readonly ChatMessage[], b: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map<number, ChatMessage>();
  for (const m of [...a, ...b]) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) => x.id - y.id);
}
