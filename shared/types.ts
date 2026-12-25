// Types shared by the server, the browser and the tests.

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';

export type WicketKind =
  | 'bowled'
  | 'caught'
  | 'lbw'
  | 'run out'
  | 'stumped'
  | 'hit wicket';

export type Bucket = '0-5' | '6-10' | '11+';

export type Decision = 'stands' | 'overturned' | 'umpires-call';

/** What a wicket did, when a ball took one. */
export type Wicket = {
  kind: WicketKind;
  playerOut: string;
  fielder: string | null;
};

/** The score as the board shows it, after a given ball. */
export type Score = {
  batting: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  target: number | null;
  need: number | null;
};

/** One delivery, exactly as it goes out on the socket. */
export type Ball = {
  type: 'ball';
  matchId: string;
  seq: number;
  gameNo: number;
  innings: number;
  over: number;
  label: string;
  legal: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  runs: number;
  wicket: Wicket | null;
  shot: string | null;
  zone: string | null;
  length: string | null;
  line: string | null;
  commentary: string;
  commentarySource: 'ai' | 'bank';
  score: Score;
  ts: number;
};

/**
 * One delivery as the game script holds it, before it is bowled.
 * The script knows the cricket; the bowl transaction adds `seq`, the score and the commentary.
 */
export type ScriptedBall = {
  innings: number;
  over: number;
  label: string;
  legal: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: Wicket | null;
  shot: string | null;
  zone: string | null;
  length: string | null;
  line: string | null;
};

export type Team = {
  code: string;
  name: string;
  players: string[];
};

/** The whole game, produced from one seed before its first ball. */
export type GameScript = {
  seed: string;
  teamA: Team;
  teamB: Team;
  balls: ScriptedBall[];
  /** Runs scored in innings 1, which sets the target for innings 2. */
  firstInningsRuns: number;
  target: number;
  result: string;
};

/** A sealed over: public seal before picks open, salt and codes only once it has ended. */
export type OverSeal = {
  gameNo: number;
  innings: number;
  over: number;
  seal: string;
  salt: string;
  codes: string;
};
