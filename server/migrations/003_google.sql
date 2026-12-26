-- Fans who sign in with Google. The Firebase user id is the identity, never the email.
ALTER TABLE users ADD COLUMN firebase_uid text UNIQUE;
