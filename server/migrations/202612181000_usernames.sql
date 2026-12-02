-- Sign-in by username; email becomes optional (owner, 2 Dec 2026). Existing users keep their id, role, password,
-- sessions and audit history. Each gets a username from the part of their email before the "@".
-- The MFA columns are no longer used by the application, and are kept (secrets stay sealed) so this can be rolled back.
--
-- Rollback (to a version that signs in by email): give every user without an email one (the old code needs it), then
--   ALTER TABLE users ALTER COLUMN email SET NOT NULL;
--   ALTER TABLE users DROP COLUMN username;

ALTER TABLE users ADD COLUMN username TEXT;

DO $$
DECLARE
  u RECORD;
  base TEXT;
  candidate TEXT;
  n INTEGER;
BEGIN
  FOR u IN SELECT id, email FROM users ORDER BY created_at, id LOOP
    base := regexp_replace(lower(split_part(u.email, '@', 1)), '[^a-z0-9._-]', '', 'g');
    base := left(regexp_replace(base, '^[._-]+', ''), 26);
    IF length(base) < 3 THEN
      base := 'user' || base;
    END IF;
    candidate := base;
    n := 1;
    WHILE EXISTS (SELECT 1 FROM users WHERE username = candidate) LOOP
      n := n + 1;
      candidate := base || n;
    END LOOP;
    UPDATE users SET username = candidate WHERE id = u.id;
  END LOOP;
END $$;

-- Lower case only, so "Waleed" and "waleed" can't be two accounts. No "@", so a username never looks like an email.
ALTER TABLE users
  ALTER COLUMN username SET NOT NULL,
  ADD CONSTRAINT users_username_format CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  ALTER COLUMN email DROP NOT NULL;
CREATE UNIQUE INDEX users_username_unique ON users (username);
