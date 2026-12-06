import { query } from "../db";
import { siemKinds } from "../siem/adapters";
import { Resource, resourcesOf, ResourceRow } from "./customer-usage";

// What a customer owns in Splunk (ADR-0025): its own Splunk connections, whole, plus the indexes assigned to it on a
// shared Splunk. An assignment on a Splunk that later became dedicated to someone is ignored, never counted twice.
export async function customerResources(customerId: string): Promise<Resource[]> {
  const dedicated = await query<ResourceRow>(
    `SELECT id AS "connectionId", name, tls_fingerprint AS fingerprint FROM connections
     WHERE kind::text = ANY($2) AND customer_id = $1 ORDER BY lower(name)`,
    [customerId, siemKinds()],
  );
  const assigned = await query<ResourceRow>(
    `SELECT k.id AS "connectionId", k.name, k.tls_fingerprint AS fingerprint, ci.index_name AS index
     FROM customer_indexes ci JOIN connections k ON k.id = ci.connection_id
     WHERE ci.customer_id = $1 AND k.kind::text = ANY($2) AND k.customer_id IS NULL ORDER BY lower(k.name), ci.index_name`,
    [customerId, siemKinds()],
  );
  return resourcesOf(dedicated, assigned);
}

// SQL condition: connection k (with index $index) belongs to customer $customer — its own Splunk, or an index assigned to
// it on a shared one. Used wherever a check looks up "the customer's connection for this index".
export const OWNS_INDEX = (index: string, customer: string) =>
  `(k.customer_id = ${customer} OR (k.customer_id IS NULL AND EXISTS (SELECT 1 FROM customer_indexes ci
     WHERE ci.connection_id = k.id AND ci.index_name = ${index} AND ci.customer_id = ${customer})))`;
