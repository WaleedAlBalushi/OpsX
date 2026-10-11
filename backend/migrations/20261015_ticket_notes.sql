CREATE TABLE IF NOT EXISTS internal_issue_notes (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    issue_id BIGINT NOT NULL REFERENCES internal_issues(id),
    author TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT note_author_length
      CHECK (length(btrim(author)) BETWEEN 1 AND 80),
    CONSTRAINT note_content_length
      CHECK (length(btrim(content)) BETWEEN 1 AND 2000)
);

CREATE INDEX IF NOT EXISTS idx_internal_issue_notes
ON internal_issue_notes(issue_id, created_at DESC);
