import json
import subprocess
from pathlib import Path

import reconcile_hec_index as probe

ROOT = Path.home() / "OpsX"

SQL = """
BEGIN;

CREATE TEMP TABLE delivery_input ON COMMIT DROP AS
SELECT *
FROM jsonb_to_recordset(:'payload'::jsonb) AS item(
    customer TEXT,
    index_name TEXT,
    sampled INTEGER,
    confirmed INTEGER,
    unverifiable INTEGER,
    unmatched_ids JSONB
);

DO $$
BEGIN
    IF (SELECT COUNT(*) FROM delivery_input) <> 3
       OR EXISTS (
           SELECT 1 FROM delivery_input
           WHERE sampled < 0 OR confirmed < 0
              OR confirmed > sampled OR unverifiable < 0
       )
       OR (
           SELECT COUNT(*)
           FROM delivery_input p
           JOIN customers c ON c.name = p.customer
           JOIN integrations i
             ON i.name = 'Splunk - ' || c.name || ' (Lab)'
            AND i.config->>'index' = p.index_name
            AND i.connector_key = 'splunk'
            AND i.enabled = TRUE
       ) <> 3
    THEN
        RAISE EXCEPTION 'Delivery verification scope invalid';
    END IF;
END $$;

INSERT INTO lab_delivery_samples(
    integration_id, sample_size, confirmed_count,
    unverifiable_count, unmatched_ids
)
SELECT
    i.id, p.sampled, p.confirmed,
    p.unverifiable, p.unmatched_ids
FROM delivery_input p
JOIN customers c ON c.name = p.customer
JOIN integrations i
  ON i.name = 'Splunk - ' || c.name || ' (Lab)'
 AND i.config->>'index' = p.index_name;

COMMIT;
"""

def main():
    samples, unverifiable = probe.load_samples()
    password = probe.get_password()
    results = []

    for index, customer in probe.INDEXES.items():
        event_ids = samples.get(index, [])
        confirmed = set()

        if event_ids:
            conditions = " OR ".join(
                f'opsx_event_id="{event_id}"'
                for event_id in event_ids
            )

            query = (
                f"search index={index} earliest=-24h latest=now "
                f"({conditions}) "
                "| stats count by opsx_event_id"
            )

            rows = probe.splunk_search(query, password)

            confirmed = {
                row["opsx_event_id"]
                for row in rows
                if row.get("opsx_event_id") in event_ids
                and int(row.get("count", 0)) > 0
            }

        unmatched = [
            event_id for event_id in event_ids
            if event_id not in confirmed
        ]

        results.append({
            "customer": customer,
            "index_name": index,
            "sampled": len(event_ids),
            "confirmed": len(confirmed),
            "unverifiable": unverifiable.get(index, 0),
            "unmatched_ids": unmatched,
        })

    # Write only after all three Splunk searches succeed.
    # No unauthenticated API write endpoint is introduced.
    process = subprocess.run(
        [
            "docker", "compose", "exec", "-T",
            "postgres", "psql", "-X",
            "-v", "ON_ERROR_STOP=1",
            "-v", "payload=" + json.dumps(results),
            "-U", "opsx", "-d", "opsx",
        ],
        input=SQL,
        text=True,
        capture_output=True,
        cwd=ROOT,
    )

    if process.returncode != 0:
        raise RuntimeError(process.stderr.strip())

    for row in results:
        print(
            f'{row["customer"]}: '
            f'{row["confirmed"]}/{row["sampled"]} searchable'
        )

    print("Delivery assurance evidence saved.")

if __name__ == "__main__":
    main()
