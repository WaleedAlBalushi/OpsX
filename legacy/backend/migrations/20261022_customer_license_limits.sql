-- Customer ingestion limits from approved service requirements.
-- No demonstration or fabricated limits are inserted.

CREATE TABLE IF NOT EXISTS customer_license_limits (
    customer_id UUID PRIMARY KEY
        REFERENCES customers(id),

    limit_gb_per_day NUMERIC(18,6) NOT NULL
        CHECK (limit_gb_per_day > 0),

    warning_percent NUMERIC(5,2) NOT NULL DEFAULT 80
        CHECK (warning_percent BETWEEN 0 AND 100),

    source_reference TEXT NOT NULL
        CHECK (length(trim(source_reference)) > 0),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
