// One place that talks to the API, and one place that keeps the token.
import type { Ball, Bucket, Team } from '#shared/types.ts';

const TOKEN_KEY = 'krikbuzz.token';

export type User = { id: string; email: string; name: string; role: string; kind: string };

export function savedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    // A private window can refuse storage. Signing in still works for this tab.
    return null;
  }
}

export function keepToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* nothing we can do, and nothing that should break the page */
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter: number | null;
  /** The whole error body, for the fields only some errors carry, such as `messageId`. */
  readonly body: Record<string, unknown>;

  constructor(status: number, code: string, message: string, retryAfter: number | null, body: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    this.body = body;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = savedToken();
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  if (token) headers.set('authorization', `Bearer ${token}`);

  const res = await fetch(path, { ...init, headers });

  if (res.status === 204) return undefined as T;

  const text = await res.text();
  const body: unknown = text ? JSON.parse(text) : null;

  if (!res.ok) {
    const problem = body as { error?: string; message?: string } | null;
    const retry = res.headers.get('retry-after');
    throw new ApiError(
      res.status,
      problem?.error ?? 'error',
      problem?.message ?? `Request failed (${res.status}).`,
      retry ? Number(retry) : null,
      (body as Record<string, unknown> | null) ?? {},
    );
  }

  return body as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  del: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'DELETE', body: body === undefined ? undefined : JSON.stringify(body) }),
};

// The shapes the server actually returns, so the components are typed end to end.

export type MatchSummary = {
  id: string;
  name: string;
  autoplay: boolean;
  latestSeq: number;
  gameNo: number;
};

export type ScoreNow = {
  batting: string;
  innings: number;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
  need: number | null;
  ballsLeft: number;
};

export type OverBall = {
  label: string;
  runsBat: number;
  extras: number;
  extraType: string | null;
  wicket: { kind: string; playerOut: string; fielder: string | null } | null;
};

export type MatchNow = {
  match: { id: string; name: string; gameNo: number; latestSeq: number };
  teams: { a: Team; b: Team } | null;
  score: ScoreNow;
  thisOver: { over: number; balls: OverBall[] };
  openOver: { gameNo: number; innings: number; over: number; seal: string | null };
  lastResults: { game_no: number; result: string }[];
};

export type BattingRow = {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: string | null;
};

export type BowlingRow = {
  name: string;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
};

export type Scorecard = {
  gameNo: number;
  innings: {
    innings: number;
    battingTeam: string;
    bowlingTeam: string;
    batting: BattingRow[];
    bowling: BowlingRow[];
    extras: { wide: number; noball: number; bye: number; legbye: number; total: number };
    fallOfWickets: { wicket: number; runs: number; overs: string; playerOut: string }[];
    partnership: { runs: number; balls: number; batters: [string, string] } | null;
    total: { runs: number; wickets: number; overs: string; runRate: number };
  }[];
  summaries: { innings: number; summary: string; highlights: { kind: string; text: string; seqs: number[] }[]; source: string }[];
};

export type Prediction = {
  matchId: string;
  gameNo: number;
  innings: number;
  over: number;
  bucket: Bucket;
  status: string;
  points: number;
  seal: string | null;
};

export type MyPick = {
  game_no: number;
  innings: number;
  over: number;
  bucket: Bucket;
  status: string;
  points: number;
  seal: string | null;
  ended: boolean | null;
  salt: string | null;
  codes: string | null;
};

export type LeaderRow = {
  rank: number | null;
  userId: string;
  name: string;
  points: number;
  picks: number;
};

export type ChatMessage = {
  id: number;
  userId: string;
  name: string;
  text: string;
  status: 'posted';
  createdAt: string;
};

export type AskAnswer = {
  answer: string;
  refused: boolean;
  askId: string | null;
  asOf: number;
  seqs: number[];
  value?: number | null;
  unchecked?: boolean;
};

export type Check = { label: string; ok: boolean; detail: string; seqs?: number[] };

export type Review = {
  kind: 'answer' | 'reconnect' | 'prediction' | 'chat' | 'app';
  claim: string;
  checks: Check[];
  decision: 'stands' | 'overturned' | 'umpires-call';
  corrected?: string;
};

export type OverReveal = {
  gameNo: number;
  innings: number;
  over: number;
  seal: string;
  ended: boolean;
  salt?: string;
  codes?: string;
  runs?: number | null;
  bucket?: string | null;
  bowled?: boolean;
};

export type Status = {
  instance: string;
  leader: boolean;
  latestSeq: Record<string, number>;
  serverTime: number;
  fans: number;
  bus: { kind: string; connected: boolean };
  aiCallsLeftToday: Record<string, number> | null;
};

export const calls = {
  matches: () => api.get<{ matches: MatchSummary[] }>('/api/matches'),
  match: (id: string) => api.get<MatchNow>(`/api/matches/${id}`),
  balls: (id: string, since: number) =>
    api.get<{ balls: Ball[]; latestSeq: number }>(`/api/matches/${id}/balls?since=${since}`),
  scorecard: (id: string) => api.get<Scorecard>(`/api/matches/${id}/scorecard`),
  predict: (id: string, innings: number, over: number, bucket: Bucket) =>
    api.post<{ prediction: Prediction }>(`/api/matches/${id}/predictions`, { innings, over, bucket }),
  myPicks: (id: string) => api.get<{ predictions: MyPick[] }>(`/api/matches/${id}/predictions/me`),
  leaderboard: (id: string, scope: 'all' | 'game') =>
    api.get<{ leaderboard: LeaderRow[]; scope: string; me: LeaderRow | null }>(
      `/api/matches/${id}/leaderboard?scope=${scope}`,
    ),
  chat: (id: string, before?: number) =>
    api.get<{ messages: ChatMessage[] }>(`/api/matches/${id}/chat${before ? `?before=${before}` : ''}`),
  say: (id: string, text: string) => api.post<{ message: ChatMessage }>(`/api/matches/${id}/chat`, { text }),
  ask: (id: string, question: string) => api.post<AskAnswer>(`/api/matches/${id}/ask`, { question }),
  askRaw: (id: string, question: string) => api.post<AskAnswer>(`/api/matches/${id}/ask/raw`, { question }),
  suggestions: (id: string) => api.get<{ suggestions: string[] }>(`/api/matches/${id}/ask/suggestions`),
  over: (id: string, gameNo: number, innings: number, over: number) =>
    api.get<OverReveal>(`/api/matches/${id}/overs?gameNo=${gameNo}&innings=${innings}&over=${over}`),
  reviewAnswer: (askId: string) => api.post<{ review: Review }>('/api/reviews', { kind: 'answer', askId }),
  reviewChat: (messageId: number) => api.post<{ review: Review }>('/api/reviews', { kind: 'chat', messageId }),
  status: () => api.get<Status>('/api/status'),
  signup: (email: string, password: string, name: string) =>
    api.post<{ token: string; user: User }>('/api/auth/signup', { email, password, name }),
  login: (email: string, password: string) =>
    api.post<{ token: string; user: User }>('/api/auth/login', { email, password }),
  providers: () =>
    api.get<{ firebase: { apiKey: string; authDomain: string; projectId: string; appId: string } | null }>('/api/auth/providers'),
  google: (idToken: string) => api.post<{ token: string; user: User }>('/api/auth/google', { idToken }),
  guest: () => api.post<{ token: string; user: User }>('/api/auth/guest'),
  me: () => api.get<{ user: User }>('/api/auth/me'),
  pushKey: () => api.get<{ key: string | null; enabled: boolean }>('/api/push/key'),
  subscribe: (matchId: string, mode: 'next' | 'every', subscription: unknown) =>
    api.post<{ subscribed: boolean }>('/api/push/subscribe', { matchId, mode, subscription }),
  unsubscribe: (endpoint: string) => api.del<void>('/api/push/subscribe', { endpoint }),
};
