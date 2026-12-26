-- When a message became visible, which is not when it was sent: moderation takes a moment,
-- and a review can post a message minutes later. The live push reads this, not the id.
ALTER TABLE chat_messages ADD COLUMN posted_at timestamptz;
CREATE INDEX chat_live ON chat_messages (match_id, posted_at) WHERE status = 'posted';
