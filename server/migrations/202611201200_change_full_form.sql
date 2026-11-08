-- Change Management: requests made with the new form are checked for completeness before submitting; requests made the
-- old way (title and reason, or an asset) keep the old, lighter rule so old callers and old rows keep working.
ALTER TABLE change_requests ADD COLUMN full_form BOOLEAN NOT NULL DEFAULT false;
