// Fan chat, and the one review per innings for a blocked message.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, calls, savedToken, type ChatMessage, type Review, type User } from '../api.ts';
import type { Live } from '../useLive.ts';

const MAX = 280;

export function Chat({
  matchId,
  live,
  user,
  onReview,
}: {
  matchId: string;
  live: Live;
  user: User | null;
  onReview(review: Review): void;
}) {
  const [history, setHistory] = useState<ChatMessage[] | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [blockedId, setBlockedId] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Follow new messages only while the fan is at the bottom, never while reading back. */
  const following = useRef(true);
  /** Messages that arrived while the fan was reading back. */
  const [below, setBelow] = useState(0);
  const count = useRef(0);

  useEffect(() => {
    calls
      .chat(matchId)
      .then((out) => setHistory(out.messages))
      .catch(() => setHistory([]));
  }, [matchId]);

  // Anyone can read along. Talking needs an account, and the server checks that too.
  const signedOut = user ? user.kind === 'guest' : !savedToken();

  const messages = mergeById(history ?? [], live.chat);

  useEffect(() => {
    const node = list.current;
    const added = messages.length - count.current;
    count.current = messages.length;
    if (!node) return;
    if (following.current) node.scrollTop = node.scrollHeight;
    else if (added > 0) setBelow((n) => n + added);
  }, [messages.length]);

  function toNewest(): void {
    following.current = true;
    setBelow(0);
    const node = list.current;
    node?.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
  }

  /** Only messages that arrive live pop in; the history is simply there. */
  const arrived = new Set(live.chat.map((m) => m.id));

  async function send(event: FormEvent): Promise<void> {
    event.preventDefault();
    const saying = text.trim();
    if (!saying || sending) return;

    setSending(true);
    setProblem(null);
    setBlockedId(null);
    try {
      const out = await calls.say(matchId, saying);
      following.current = true;
      setHistory((held) => mergeById(held ?? [], [out.message]));
      setText('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setBlockedId(Number(err.body.messageId) || null);
        setProblem('That message was blocked as abusive. Nobody else saw it.');
      } else if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setProblem('Sign in to chat.');
      } else if (err instanceof ApiError && err.status === 429) {
        setProblem('You are sending too fast. Wait a few seconds.');
      } else {
        setProblem('Your message was not sent. Try again.');
      }
    } finally {
      setSending(false);
    }
  }

  async function review(messageId: number): Promise<void> {
    try {
      const out = await calls.reviewChat(messageId);
      onReview(out.review);
      if (out.review.decision === 'overturned') setText('');
      setBlockedId(null);
      setProblem(null);
    } catch {
      setProblem('That did not work. Try again.');
    }
  }

  return (
    <section className="section chat" aria-labelledby="chat-title">
      <h2 id="chat-title">Fan chat</h2>

      <ul
        className="messages"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          if (following.current && below > 0) setBelow(0);
        }}
      >
        {history !== null && messages.length === 0 && (
          <li className="empty">No messages yet. Be the first to say something.</li>
        )}
        {messages.map((m, i) => {
          const mine = m.userId === user?.id;
          const follows = messages[i - 1]?.userId === m.userId; // the same fan, still talking
          return (
            <li
              key={m.id}
              className={`message${mine ? ' mine' : ''}${follows ? ' follows' : ''}${arrived.has(m.id) ? ' arrived' : ''}`}
            >
              {!mine && (
                <span className={`avatar avatar-${toneFor(m.userId)}`} aria-hidden="true">
                  {follows ? '' : m.name.charAt(0).toUpperCase()}
                </span>
              )}
              <div className={`bubble${onlyEmoji(m.text) ? ' bubble-emoji' : ''}`}>
                <p className={follows ? 'visually-hidden' : 'bubble-name'}>
                  {mine ? 'You' : m.name} <time dateTime={m.createdAt}>{clock(m.createdAt)}</time>
                </p>
                <p>{m.text}</p>
              </div>
            </li>
          );
        })}
      </ul>

      {below > 0 && (
        <button type="button" className="chat-below" onClick={toNewest}>
          {below === 1 ? '1 new message' : `${below} new messages`} <span aria-hidden="true">↓</span>
        </button>
      )}

      {problem && (
        <p className="error" role="alert">
          {problem}{' '}
          {blockedId !== null && (
            <button type="button" className="link" onClick={() => void review(blockedId)}>
              Ask for a second look
            </button>
          )}
        </p>
      )}

      {signedOut ? (
        <a className="button chat-join" href="/login?next=%2Flive%23chat">
          Sign in to chat
        </a>
      ) : (
      <form className="composer" onSubmit={(e) => void send(e)}>
        <label htmlFor="say" className="visually-hidden">
          Message
        </label>
        <input
          id="say"
          name="message"
          type="text"
          autoComplete="off"
          enterKeyHint="send"
          value={text}
          maxLength={MAX}
          placeholder="Say something…"
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="button" disabled={sending}>
          Send
        </button>
      </form>
      )}
      {text.length > MAX - 40 && <p className="quiet">{MAX - text.length} characters left</p>}
    </section>
  );
}

/** One to three emoji and nothing else, which read better large and without a bubble. */
const onlyEmoji = (text: string): boolean =>
  /^(?:\p{Extended_Pictographic}[\p{Emoji_Modifier}\u200d\ufe0f\p{Extended_Pictographic}]*\s*){1,3}$/u.test(text.trim());

/** A fan keeps the same one of four colours for as long as they talk. */
function toneFor(userId: string): number {
  let sum = 0;
  for (const c of userId) sum = (sum * 31 + c.charCodeAt(0)) % 9973;
  return sum % 4;
}

const clock = (at: string): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** The socket and the history overlap, so merge on id rather than appending blindly. */
function mergeById(a: readonly ChatMessage[], b: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map<number, ChatMessage>();
  for (const m of [...a, ...b]) byId.set(m.id, m);
  return [...byId.values()].sort((x, y) => x.id - y.id);
}
