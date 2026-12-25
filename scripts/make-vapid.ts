// Generate the VAPID key pair for wicket alerts.
// Run once:  npm run vapid
// Put the two keys in .env and in Railway's variables. They never go in the repo.
import { generateVAPIDKeys } from 'web-push';

const keys = generateVAPIDKeys();

console.log('Add these to .env and to Railway:\n');
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log('VAPID_SUBJECT=mailto:you@example.com');
console.log('\nThe private key is a secret. Do not commit it.');
