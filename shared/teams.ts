// India against Pakistan, with invented players. The model then has no real statistics to
// leak, and a question about a real player is easy to refuse.
import type { Team } from './types.ts';

export const TEAMS: readonly Team[] = [
  {
    code: 'IND',
    name: 'India',
    players: [
      'Ishan Rao', 'Aniket Pawar', 'Devdatt Naik', 'Arjun Nadar', 'Anoop Menon',
      'Lakhan Bhati', 'Omkar Phadke', 'Nikhil Chacko', 'Harsh Salvi', 'Sohan Godara',
      'Mahesh Teja',
    ],
  },
  {
    code: 'PAK',
    name: 'Pakistan',
    players: [
      'Hamza Gilani', 'Bilal Siyal', 'Saad Mirza', 'Usman Lodhi', 'Faisal Baloch',
      'Zain Durrani', 'Kashif Gondal', 'Tariq Janjua', 'Adeel Kiyani', 'Rehan Bukhari',
      'Waqas Soomro',
    ],
  },
];

export function teamByCode(code: string): Team | undefined {
  return TEAMS.find((t) => t.code === code);
}
