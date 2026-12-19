import { database } from '../persistence/database';
import { getCustomerLicenseAttribution } from './license-attribution.service';

export async function runCustomerLicenseAssurance() {
  const rule = await database.query(`
    SELECT id FROM assurance_rules
    WHERE rule_key = 'CUSTOMER_LICENSE_USAGE'
      AND enabled = TRUE
    ORDER BY version DESC
    LIMIT 1
  `);

  if (!rule.rows.length) {
    throw new Error('Customer licence assurance rule is missing.');
  }

  const { customers } = await getCustomerLicenseAttribution();

  for (const customer of customers) {
    const result = customer.licenseAssurance;

    await database.query(`
      INSERT INTO assurance_results (
        customer_id, rule_id, check_type, pipeline_stage,
        status, data_confidence, expected_snapshot,
        actual_snapshot, reason, evaluated_at
      )
      VALUES (
        $1, $2, 'CUSTOMER_LICENSE_USAGE', 'SIEM',
        $3, $4, $5, $6, $7, NOW()
      )
    `, [
      customer.customerId,
      rule.rows[0].id,
      result.status,
      customer.attributedHosts > 0 ? 'PARTIAL' : 'UNAVAILABLE',
      JSON.stringify({
        limitGbDay: customer.limitGbDay,
        limitSource: customer.limitSource,
      }),
      JSON.stringify({
        licensedBytesToday: customer.attributedBytesToday,
        usagePercent: result.usagePercent,
        expectedHosts: customer.expectedHosts,
        attributedHosts: customer.attributedHosts,
        sharedHosts: customer.sharedHosts,
        attributionStatus: customer.attributionStatus,
        measurement: 'SPLUNK_HOST_LICENSE_BYTES_TODAY',
        coverage: 'PARTIAL',
      }),
      result.reason,
    ]);

    console.log(
      `CUSTOMER_LICENSE_USAGE ${customer.customer}: ${result.status}`
    );
  }
}
