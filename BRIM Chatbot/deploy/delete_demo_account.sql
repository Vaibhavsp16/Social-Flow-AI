-- Removes the demo account and everything it owns.
--
-- Run in the Neon SQL editor against the production database (the one Render uses).
-- Use this instead of a bare DELETE FROM users so the statement still works on a database
-- whose foreign keys were created before ON DELETE CASCADE was declared.
--
-- Children are removed in dependency order, then the user, all in one transaction: a partial
-- failure rolls back rather than leaving a half-deleted bot answering on a public slug.

BEGIN;

-- 1. Inspect before deleting. Expect one row: the demo user.
SELECT id, name, email, auth_provider, created_at
FROM users
WHERE email = 'vaibhav@example.com';

-- 2. Inspect the blast radius: the bots that will disappear.
SELECT b.id, b.name, b.shareable_slug, b.status
FROM bots b
JOIN projects p ON p.id = b.project_id
JOIN users u ON u.id = p.user_id
WHERE u.email = 'vaibhav@example.com';

-- 3. Delete leaves first.
DELETE FROM messages
WHERE conversation_id IN (
    SELECT c.id FROM conversations c
    JOIN bots b ON b.id = c.bot_id
    JOIN projects p ON p.id = b.project_id
    JOIN users u ON u.id = p.user_id
    WHERE u.email = 'vaibhav@example.com'
);

DELETE FROM meetings
WHERE bot_id IN (
    SELECT b.id FROM bots b
    JOIN projects p ON p.id = b.project_id
    JOIN users u ON u.id = p.user_id
    WHERE u.email = 'vaibhav@example.com'
);

DELETE FROM leads
WHERE bot_id IN (
    SELECT b.id FROM bots b
    JOIN projects p ON p.id = b.project_id
    JOIN users u ON u.id = p.user_id
    WHERE u.email = 'vaibhav@example.com'
);

DELETE FROM conversations
WHERE bot_id IN (
    SELECT b.id FROM bots b
    JOIN projects p ON p.id = b.project_id
    JOIN users u ON u.id = p.user_id
    WHERE u.email = 'vaibhav@example.com'
);

DELETE FROM knowledge_chunks
WHERE bot_id IN (
    SELECT b.id FROM bots b
    JOIN projects p ON p.id = b.project_id
    JOIN users u ON u.id = p.user_id
    WHERE u.email = 'vaibhav@example.com'
);

DELETE FROM knowledge_sources
WHERE bot_id IN (
    SELECT b.id FROM bots b
    JOIN projects p ON p.id = b.project_id
    JOIN users u ON u.id = p.user_id
    WHERE u.email = 'vaibhav@example.com'
);

DELETE FROM properties
WHERE bot_id IN (
    SELECT b.id FROM bots b
    JOIN projects p ON p.id = b.project_id
    JOIN users u ON u.id = p.user_id
    WHERE u.email = 'vaibhav@example.com'
);

DELETE FROM bots
WHERE project_id IN (
    SELECT p.id FROM projects p
    JOIN users u ON u.id = p.user_id
    WHERE u.email = 'vaibhav@example.com'
);

DELETE FROM projects
WHERE user_id IN (SELECT id FROM users WHERE email = 'vaibhav@example.com');

-- activity_events.user_id is ON DELETE SET NULL, so history rows survive detached.
DELETE FROM users WHERE email = 'vaibhav@example.com';

COMMIT;

-- 4. Verify. Both queries must return zero rows.
SELECT count(*) AS remaining_users FROM users WHERE email = 'vaibhav@example.com';
SELECT count(*) AS remaining_bots FROM bots WHERE shareable_slug = 'brim-industry-assistant-2';
