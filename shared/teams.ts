// Every team and player here is invented. The model then has no real statistics to leak,
// and a question about a real player is easy to refuse.
import type { Team } from './types.ts';

export const TEAMS: readonly Team[] = [
  {
    code: 'KON',
    name: 'Konkan Kites',
    players: [
      'Ishan Rao', 'Aniket Pawar', 'Devdatt Naik', 'Rohit Shetty', 'Yash Gokhale',
      'Omkar Phadke', 'Sumit Dalvi', 'Kiran Chavan', 'Tanmay Bhonsle', 'Harsh Salvi',
      'Nilesh Rane',
    ],
  },
  {
    code: 'DEC',
    name: 'Deccan Dust Devils',
    players: [
      'Sai Reddy', 'Pranav Varma', 'Arjun Nadar', 'Vishnu Pillai', 'Karthik Iyer',
      'Ganesh Sastry', 'Mahesh Kolla', 'Ravi Bandi', 'Dinesh Teja', 'Suresh Marri',
      'Bhanu Gundu',
    ],
  },
  {
    code: 'MAL',
    name: 'Malabar Mariners',
    players: [
      'Anoop Menon', 'Jithin Kurup', 'Sreejith Thampi', 'Alan Varghese', 'Rahul Panicker',
      'Bijoy Elias', 'Nikhil Chacko', 'Tony Zachariah', 'Manu Ninan', 'Febin Mathai',
      'Sanju Oommen',
    ],
  },
  {
    code: 'ARA',
    name: 'Aravalli Anchors',
    players: [
      'Digvijay Rathore', 'Bhanwar Shekhawat', 'Lakhan Bhati', 'Mahipal Solanki', 'Ranvir Jhala',
      'Ayush Purohit', 'Deepak Charan', 'Uday Mewar', 'Sohan Godara', 'Vikram Bishnoi',
      'Jagat Tanwar',
    ],
  },
];

export function teamByCode(code: string): Team | undefined {
  return TEAMS.find((t) => t.code === code);
}
