-- UI fixtures (final improvements part 3): TEST DATA ONLY, for a throwaway stack (deploy/test-ui-fixtures.sh).
-- Two customers, an AWS account with instances, volumes, snapshots, network, an alarm, and the coverage OpsX would
-- record for a real account (support-plan, SCP and IAM refusals, a throttled read, a service not enabled); recovery
-- agents with discovered inventories, S3 storage, a recovery key and schedules. Backups themselves are added by
-- seed-ui-backups.py from the items the workspace lists. Never load this into a real OpsX.
BEGIN;
INSERT INTO customers (id, name, code, status, timezone) VALUES
  ('a5000000-0000-4000-8000-000000000001', 'Aster Finance', 'aster', 'live', 'Europe/Stockholm'),
  ('c3000000-0000-4000-8000-000000000002', 'Cedar Logistics', 'cedar', 'live', 'Europe/Stockholm')
ON CONFLICT DO NOTHING;

INSERT INTO connections (id, name, kind, host, port, customer_id) VALUES
  ('aa000000-0000-4000-8000-000000000001', 'AWS lab (fixture)', 'aws', '', 443, NULL),
  ('aa000000-0000-4000-8000-000000000002', 'Fixture SSM', 'aws_ssm', '', 443, NULL)
ON CONFLICT DO NOTHING;

-- ---- AWS account ----------------------------------------------------------------------------------------------------
INSERT INTO aws_accounts (id, connection_id, expected_account_id, account_id, identity, auth_mode, regions, region_mode, doctor, doctor_at, last_read, enabled_regions, enabled_regions_at)
SELECT 'ab000000-0000-4000-8000-000000000001', 'aa000000-0000-4000-8000-000000000001', '111122223333', '111122223333',
  'arn:aws:sts::111122223333:assumed-role/OpsXReadOnly/i-0f9e0000000005', 'default_chain', '{eu-north-1,eu-west-1}', 'list',
  (SELECT jsonb_agg(s) FROM (
     SELECT jsonb_build_object('name', n, 'state', st, 'detail', d) || CASE WHEN f IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('fix', f) END AS s
     FROM (VALUES
       ('Credentials', 'ok', 'Temporary credentials from the instance role; nothing stored', NULL),
       ('Identity', 'ok', 'arn:aws:sts::111122223333:assumed-role/OpsXReadOnly/i-0f9e0000000005', NULL),
       ('Account', 'ok', '111122223333, as registered', NULL),
       ('Regions', 'ok', 'eu-north-1, eu-west-1 enabled', NULL),
       ('Coverage · AWS Health', 'warn', 'SubscriptionRequiredException: The AWS Premium Support Subscription is required to use this service.', 'AWS Health needs a Business, Enterprise On-Ramp or Enterprise support plan. Nothing to change in IAM.'),
       ('Coverage · GuardDuty findings', 'warn', 'AccessDeniedException: ... is not authorized to perform: guardduty:ListDetectors with an explicit deny in a service control policy', 'An organization SCP denies it. Your AWS Organizations administrators decide; IAM cannot override it.'),
       ('Coverage · Security Hub findings', 'warn', 'AccessDeniedException: ... securityhub:GetFindings with an explicit deny in a service control policy', 'An organization SCP denies it.'),
       ('Coverage · Inspector findings', 'warn', 'AccessDeniedException: ... inspector2:ListFindings with an explicit deny in a service control policy', 'An organization SCP denies it.'),
       ('Coverage · IAM Access Analyzer findings', 'warn', 'AccessDeniedException: ... access-analyzer:ListAnalyzers with an explicit deny in a service control policy', 'An organization SCP denies it.'),
       ('Coverage · KMS keys', 'warn', 'AccessDeniedException: ... kms:ListKeys because no identity-based policy allows the kms:ListKeys action', 'Add kms:ListKeys and kms:DescribeKey to the OpsX read-only policy.')
     ) v(n, st, d, f)
     UNION ALL
     SELECT jsonb_build_object('name', 'Coverage · ' || t, 'state', 'ok', 'detail', 'allowed')
     FROM unnest(ARRAY['VPCs','Subnets','Route tables','Internet gateways','NAT gateways','VPC endpoints','Peering','Transit gateways','VPN','Security groups','Network ACLs',
       'Network interfaces','Elastic IPs','Load balancers','EC2 instances','Auto Scaling groups','Lambda functions','Images','EBS volumes','EBS snapshots','S3 buckets','RDS databases',
       'ECS clusters','EKS clusters','DynamoDB tables','EFS file systems','Backup vaults','Route 53 zones','CloudFront','API Gateway','Resource Explorer','CloudWatch alarms',
       'Organizations accounts','IAM authorization','IAM credentials','CloudTrail trails','AWS Config recorders','WAF web ACLs','S3 security','CloudTrail events']) t
  ) q),
  now() - interval '2 hours', '{}', '{eu-north-1,eu-west-1,us-east-1}', now() - interval '1 day'
ON CONFLICT DO NOTHING;
UPDATE connections SET status = 'partial', last_test_at = now() - interval '2 hours' WHERE id = 'aa000000-0000-4000-8000-000000000001';
INSERT INTO aws_account_customers (account_id, customer_id) VALUES ('ab000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002') ON CONFLICT DO NOTHING;

-- Resources (eu-north-1 unless stated). r(type, id, name, state, config, status, collector)
CREATE TEMP TABLE fx (type text, rid text, name text, state text, region text, config jsonb, status jsonb, collector text, tags jsonb DEFAULT '{}');
INSERT INTO fx VALUES
 ('vpc', 'vpc-0a1lab', 'lab-vpc', 'available', 'eu-north-1', '{"cidr":"10.20.0.0/16"}', NULL, 'vpc.vpcs'),
 ('subnet', 'subnet-0pub1a', 'lab-public-a', 'available', 'eu-north-1', '{"vpcId":"vpc-0a1lab","zone":"eu-north-1a","cidr":"10.20.1.0/24","mapPublicIp":true}', NULL, 'vpc.subnets'),
 ('subnet', 'subnet-0prv1a', 'lab-private-a', 'available', 'eu-north-1', '{"vpcId":"vpc-0a1lab","zone":"eu-north-1a","cidr":"10.20.10.0/24"}', NULL, 'vpc.subnets'),
 ('route_table', 'rtb-0main', 'lab-main', NULL, 'eu-north-1', '{"vpcId":"vpc-0a1lab","main":true,"routes":[{"destination":"10.20.0.0/16","target":"local","targetType":"local","state":"active"},{"destination":"0.0.0.0/0","target":"igw-0lab","targetType":"internet_gateway","state":"active"}]}', NULL, 'vpc.route_tables'),
 ('internet_gateway', 'igw-0lab', 'lab-igw', 'available', 'eu-north-1', '{"vpcId":"vpc-0a1lab"}', NULL, 'vpc.internet_gateways'),
 ('network_acl', 'acl-0lab', 'lab-default-acl', NULL, 'eu-north-1', '{"vpcId":"vpc-0a1lab","default":true,"subnets":["subnet-0pub1a","subnet-0prv1a"],"entries":[{"rule":100,"egress":false,"action":"allow","protocol":"-1","cidr":"0.0.0.0/0","from":null,"to":null},{"rule":32767,"egress":false,"action":"deny","protocol":"-1","cidr":"0.0.0.0/0","from":null,"to":null},{"rule":100,"egress":true,"action":"allow","protocol":"-1","cidr":"0.0.0.0/0","from":null,"to":null}]}', NULL, 'vpc.network_acls'),
 ('security_group', 'sg-0splunk', 'splunk-indexers', NULL, 'eu-north-1', '{"vpcId":"vpc-0a1lab","description":"Splunk indexers","ingress":[{"protocol":"tcp","from":8089,"to":8089,"cidrs":["10.20.0.0/16"],"ipv6":[],"groups":[],"descriptions":["Management port from the VPC"]},{"protocol":"tcp","from":9997,"to":9997,"cidrs":["10.0.0.0/8"],"ipv6":[],"groups":[],"descriptions":["Forwarders"]},{"protocol":"tcp","from":22,"to":22,"cidrs":["0.0.0.0/0"],"ipv6":[],"groups":[],"descriptions":["SSH (temporary)"]},{"protocol":"tcp","from":8000,"to":8000,"cidrs":["203.0.113.10/32"],"ipv6":[],"groups":[],"descriptions":["Web UI from the SOC office"]}],"egress":[{"protocol":"-1","from":null,"to":null,"cidrs":["0.0.0.0/0"],"ipv6":[],"groups":[]}]}', NULL, 'ec2.security_groups'),
 ('security_group', 'sg-0opsx', 'opsx-web', NULL, 'eu-north-1', '{"vpcId":"vpc-0a1lab","description":"OpsX","ingress":[{"protocol":"tcp","from":443,"to":443,"cidrs":["203.0.113.0/24"],"ipv6":[],"groups":[],"descriptions":["SOC network"]}],"egress":[{"protocol":"-1","from":null,"to":null,"cidrs":["0.0.0.0/0"],"ipv6":[],"groups":[]}]}', NULL, 'ec2.security_groups'),
 ('ec2_instance', 'i-0a51000000a5e7', 'aster-splunk-01', 'running', 'eu-north-1', '{"instanceType":"m6i.xlarge","vpcId":"vpc-0a1lab","subnetId":"subnet-0prv1a","zone":"eu-north-1a","privateIp":"10.20.10.21","securityGroups":["sg-0splunk"],"volumes":[{"volumeId":"vol-0aster0root","device":"/dev/xvda"},{"volumeId":"vol-0aster0data","device":"/dev/sdf"}],"iamProfile":"arn:aws:iam::111122223333:instance-profile/splunk-indexer","platform":"Linux/UNIX","imageId":"ami-0ubuntu2404","launchTime":"2026-10-02T08:10:00Z","architecture":"x86_64"}', '{"instanceStatus":"ok","systemStatus":"ok","ebsStatus":"ok","failing":[],"events":[]}', 'ec2.instances'),
 ('ec2_instance', 'i-0c3d000000ced0', 'cedar-splunk-01', 'running', 'eu-north-1', '{"instanceType":"m6i.2xlarge","vpcId":"vpc-0a1lab","subnetId":"subnet-0pub1a","zone":"eu-north-1a","privateIp":"10.20.1.31","publicIp":"16.170.0.31","securityGroups":["sg-0splunk"],"volumes":[{"volumeId":"vol-0cedar0root","device":"/dev/xvda"},{"volumeId":"vol-0cedar0data","device":"/dev/sdf"},{"volumeId":"vol-0cedar0cold","device":"/dev/sdg"}],"iamProfile":"arn:aws:iam::111122223333:instance-profile/splunk-indexer","platform":"Linux/UNIX","imageId":"ami-0ubuntu2404","launchTime":"2026-09-14T11:00:00Z","architecture":"x86_64"}', '{"instanceStatus":"ok","systemStatus":"ok","ebsStatus":"ok","failing":[],"events":[]}', 'ec2.instances'),
 ('ec2_instance', 'i-0f9e0000000005', 'opsx-01', 'running', 'eu-north-1', '{"instanceType":"t3.large","vpcId":"vpc-0a1lab","subnetId":"subnet-0prv1a","zone":"eu-north-1a","privateIp":"10.20.10.5","securityGroups":["sg-0opsx"],"volumes":[{"volumeId":"vol-0opsx00root","device":"/dev/xvda"}],"iamProfile":"arn:aws:iam::111122223333:instance-profile/opsx","platform":"Linux/UNIX","imageId":"ami-0ubuntu2404","launchTime":"2026-11-20T07:30:00Z","architecture":"x86_64"}', '{"instanceStatus":"ok","systemStatus":"ok","ebsStatus":"ok","failing":[],"events":[]}', 'ec2.instances'),
 ('ec2_instance', 'i-0b77000000f0d2', 'cedar-heavy-forwarder-warehouse-gothenburg-02', 'stopped', 'eu-north-1', '{"instanceType":"t3.medium","vpcId":"vpc-0a1lab","subnetId":"subnet-0prv1a","zone":"eu-north-1a","privateIp":"10.20.10.77","securityGroups":["sg-0splunk"],"volumes":[],"platform":"Linux/UNIX","architecture":"arm64"}', NULL, 'ec2.instances'),
 ('ebs_volume', 'vol-0aster0root', 'aster-splunk-01 root', 'in-use', 'eu-north-1', '{"attachments":[{"instanceId":"i-0a51000000a5e7","device":"/dev/xvda","deleteOnTermination":true,"state":"attached"}],"sizeGiB":40,"volumeType":"gp3","iops":3000,"throughput":125,"encrypted":true,"kmsKey":"alias/aws/ebs","zone":"eu-north-1a"}', NULL, 'ec2.volumes'),
 ('ebs_volume', 'vol-0aster0data', 'aster-splunk-01 indexes', 'in-use', 'eu-north-1', '{"attachments":[{"instanceId":"i-0a51000000a5e7","device":"/dev/sdf","deleteOnTermination":false,"state":"attached"}],"sizeGiB":500,"volumeType":"gp3","iops":6000,"throughput":250,"encrypted":true,"kmsKey":"alias/aws/ebs","zone":"eu-north-1a"}', NULL, 'ec2.volumes'),
 ('ebs_volume', 'vol-0cedar0root', 'cedar-splunk-01 root', 'in-use', 'eu-north-1', '{"attachments":[{"instanceId":"i-0c3d000000ced0","device":"/dev/xvda","deleteOnTermination":true,"state":"attached"}],"sizeGiB":50,"volumeType":"gp2","iops":150,"encrypted":false,"zone":"eu-north-1a"}', NULL, 'ec2.volumes'),
 ('ebs_volume', 'vol-0cedar0data', 'cedar-splunk-01 hot/warm', 'in-use', 'eu-north-1', '{"attachments":[{"instanceId":"i-0c3d000000ced0","device":"/dev/sdf","deleteOnTermination":false,"state":"attached"}],"sizeGiB":1000,"volumeType":"gp3","iops":8000,"throughput":500,"encrypted":true,"kmsKey":"alias/splunk","zone":"eu-north-1a"}', NULL, 'ec2.volumes'),
 ('ebs_volume', 'vol-0cedar0cold', 'cedar-splunk-01 cold', 'in-use', 'eu-north-1', '{"attachments":[{"instanceId":"i-0c3d000000ced0","device":"/dev/sdg","deleteOnTermination":false,"state":"attached"}],"sizeGiB":2000,"volumeType":"st1","encrypted":true,"kmsKey":"alias/splunk","zone":"eu-north-1a"}', NULL, 'ec2.volumes'),
 ('ebs_volume', 'vol-0opsx00root', 'opsx-01 root', 'in-use', 'eu-north-1', '{"attachments":[{"instanceId":"i-0f9e0000000005","device":"/dev/xvda","deleteOnTermination":true,"state":"attached"}],"sizeGiB":80,"volumeType":"gp3","iops":3000,"throughput":125,"encrypted":true,"kmsKey":"alias/aws/ebs","zone":"eu-north-1a"}', NULL, 'ec2.volumes'),
 ('ebs_volume', 'vol-0orphan00old', 'old-indexer-data (detached)', 'available', 'eu-north-1', '{"attachments":[],"sizeGiB":750,"volumeType":"gp2","iops":2250,"encrypted":false,"zone":"eu-north-1a","snapshotId":"snap-0legacy"}', NULL, 'ec2.volumes'),
 ('ebs_snapshot', 'snap-0aster0d1', NULL, 'completed', 'eu-north-1', ('{"volumeId":"vol-0aster0data","volumeSize":500,"encrypted":true,"progress":"100%","startTime":"' || to_char(now() - interval '20 hours', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '"}')::jsonb, NULL, 'ec2.snapshots'),
 ('ebs_snapshot', 'snap-0aster0d8', NULL, 'completed', 'eu-north-1', ('{"volumeId":"vol-0aster0data","volumeSize":500,"encrypted":true,"progress":"100%","startTime":"' || to_char(now() - interval '8 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '"}')::jsonb, NULL, 'ec2.snapshots'),
 ('ebs_snapshot', 'snap-0aster0r1', NULL, 'completed', 'eu-north-1', ('{"volumeId":"vol-0aster0root","volumeSize":40,"encrypted":true,"progress":"100%","startTime":"' || to_char(now() - interval '20 hours', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '"}')::jsonb, NULL, 'ec2.snapshots'),
 ('ebs_snapshot', 'snap-0opsx0r3', NULL, 'completed', 'eu-north-1', ('{"volumeId":"vol-0opsx00root","volumeSize":80,"encrypted":true,"progress":"100%","startTime":"' || to_char(now() - interval '3 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '"}')::jsonb, NULL, 'ec2.snapshots'),
 ('network_interface', 'eni-0aster', NULL, 'in-use', 'eu-north-1', '{"instanceId":"i-0a51000000a5e7","subnetId":"subnet-0prv1a","privateIp":"10.20.10.21","hasPublicIp":false,"sourceDestCheck":true,"groups":["sg-0splunk"]}', NULL, 'ec2.network_interfaces'),
 ('network_interface', 'eni-0cedar', NULL, 'in-use', 'eu-north-1', '{"instanceId":"i-0c3d000000ced0","subnetId":"subnet-0pub1a","privateIp":"10.20.1.31","hasPublicIp":true,"sourceDestCheck":true,"groups":["sg-0splunk"]}', NULL, 'ec2.network_interfaces'),
 ('iam_role', 'splunk-indexer', 'splunk-indexer', NULL, 'global', '{"instanceProfiles":["arn:aws:iam::111122223333:instance-profile/splunk-indexer"],"attached":[{"name":"AmazonSSMManagedInstanceCore","arn":"arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"},{"name":"CloudWatchAgentServerPolicy","arn":"arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy"}],"inline":[{"name":"splunk-s3-frozen"}],"trustedPrincipals":["ec2.amazonaws.com"]}', '{"lastUsed":"2026-12-10T22:00:00Z"}', 'iam.authorization'),
 ('cloudwatch_alarm', 'cedar-splunk-01-cpu-high', 'cedar-splunk-01-cpu-high', 'ALARM', 'eu-north-1', '{"metric":"CPUUtilization","namespace":"AWS/EC2","threshold":85,"comparison":"GreaterThanThreshold","period":300}', ('{"reason":"Threshold Crossed: 3 datapoints were greater than the threshold (85.0).","since":"' || to_char(now() - interval '35 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '"}')::jsonb, 'cloudwatch.alarms'),
 ('cloudwatch_alarm', 'aster-splunk-01-status', 'aster-splunk-01-status-check', 'OK', 'eu-north-1', '{"metric":"StatusCheckFailed","namespace":"AWS/EC2","threshold":0,"comparison":"GreaterThanThreshold","period":60}', '{"reason":"Threshold Crossed: no datapoints were greater than the threshold"}', 'cloudwatch.alarms'),
 ('s3_bucket', 'opsx-backups-fixture-eun1', 'opsx-backups-fixture-eun1', NULL, 'global', '{"region":"eu-north-1","versioning":"Enabled","encryption":"aws:kms","publicAccessBlock":true}', NULL, 's3.buckets'),
 ('lambda_function', 'cedar-ingest-normalizer', 'cedar-ingest-normalizer', 'Active', 'eu-west-1', '{"runtime":"python3.12","memoryMb":512,"timeoutS":60}', NULL, 'lambda.functions');
INSERT INTO aws_resources (account_id, region, type, resource_id, name, state, tags, config, status, status_at, collector, observed_at, first_seen)
SELECT 'ab000000-0000-4000-8000-000000000001', region, type, rid, name, state, tags, config, status, CASE WHEN status IS NULL THEN NULL ELSE now() END, collector, now() - interval '4 minutes', now() - interval '40 days' FROM fx
ON CONFLICT DO NOTHING;
INSERT INTO aws_resource_links (account_id, region, collector, from_type, from_id, relation, to_type, to_id, evidence)
SELECT 'ab000000-0000-4000-8000-000000000001', 'eu-north-1', c, ft, fi, rel, tt, ti, jsonb_build_object('call', call, 'field', field)
FROM (VALUES
  ('ec2.instances', 'ec2_instance', 'i-0a51000000a5e7', 'in_subnet', 'subnet', 'subnet-0prv1a', 'ec2:DescribeInstances', 'SubnetId'),
  ('ec2.instances', 'ec2_instance', 'i-0c3d000000ced0', 'in_subnet', 'subnet', 'subnet-0pub1a', 'ec2:DescribeInstances', 'SubnetId'),
  ('ec2.instances', 'ec2_instance', 'i-0f9e0000000005', 'in_subnet', 'subnet', 'subnet-0prv1a', 'ec2:DescribeInstances', 'SubnetId'),
  ('ec2.instances', 'ec2_instance', 'i-0a51000000a5e7', 'uses', 'security_group', 'sg-0splunk', 'ec2:DescribeInstances', 'SecurityGroups'),
  ('ec2.instances', 'ec2_instance', 'i-0c3d000000ced0', 'uses', 'security_group', 'sg-0splunk', 'ec2:DescribeInstances', 'SecurityGroups'),
  ('ec2.instances', 'ec2_instance', 'i-0f9e0000000005', 'uses', 'security_group', 'sg-0opsx', 'ec2:DescribeInstances', 'SecurityGroups'),
  ('ec2.volumes', 'ebs_volume', 'vol-0aster0root', 'attached_to', 'ec2_instance', 'i-0a51000000a5e7', 'ec2:DescribeVolumes', 'Attachments'),
  ('ec2.volumes', 'ebs_volume', 'vol-0aster0data', 'attached_to', 'ec2_instance', 'i-0a51000000a5e7', 'ec2:DescribeVolumes', 'Attachments'),
  ('ec2.volumes', 'ebs_volume', 'vol-0cedar0root', 'attached_to', 'ec2_instance', 'i-0c3d000000ced0', 'ec2:DescribeVolumes', 'Attachments'),
  ('ec2.volumes', 'ebs_volume', 'vol-0cedar0data', 'attached_to', 'ec2_instance', 'i-0c3d000000ced0', 'ec2:DescribeVolumes', 'Attachments'),
  ('ec2.volumes', 'ebs_volume', 'vol-0cedar0cold', 'attached_to', 'ec2_instance', 'i-0c3d000000ced0', 'ec2:DescribeVolumes', 'Attachments'),
  ('ec2.volumes', 'ebs_volume', 'vol-0opsx00root', 'attached_to', 'ec2_instance', 'i-0f9e0000000005', 'ec2:DescribeVolumes', 'Attachments'),
  ('ec2.snapshots', 'ebs_snapshot', 'snap-0aster0d1', 'snapshot_of', 'ebs_volume', 'vol-0aster0data', 'ec2:DescribeSnapshots', 'VolumeId'),
  ('ec2.snapshots', 'ebs_snapshot', 'snap-0aster0r1', 'snapshot_of', 'ebs_volume', 'vol-0aster0root', 'ec2:DescribeSnapshots', 'VolumeId'),
  ('ec2.snapshots', 'ebs_snapshot', 'snap-0opsx0r3', 'snapshot_of', 'ebs_volume', 'vol-0opsx00root', 'ec2:DescribeSnapshots', 'VolumeId'),
  ('vpc.subnets', 'subnet', 'subnet-0pub1a', 'in_vpc', 'vpc', 'vpc-0a1lab', 'ec2:DescribeSubnets', 'VpcId'),
  ('vpc.subnets', 'subnet', 'subnet-0prv1a', 'in_vpc', 'vpc', 'vpc-0a1lab', 'ec2:DescribeSubnets', 'VpcId'),
  ('cloudwatch.alarms', 'cloudwatch_alarm', 'cedar-splunk-01-cpu-high', 'monitors', 'ec2_instance', 'i-0c3d000000ced0', 'cloudwatch:DescribeAlarms', 'Dimensions'),
  ('cloudwatch.alarms', 'cloudwatch_alarm', 'aster-splunk-01-status', 'monitors', 'ec2_instance', 'i-0a51000000a5e7', 'cloudwatch:DescribeAlarms', 'Dimensions')
) v(c, ft, fi, rel, tt, ti, call, field)
ON CONFLICT DO NOTHING;

-- Coverage: every collector in both Regions (global ones once), then the refusals a real account shows.
INSERT INTO aws_coverage (account_id, region, collector, state, count, last_attempt, last_success, duration_ms)
SELECT 'ab000000-0000-4000-8000-000000000001'::uuid, r, c, 'complete', (abs(hashtext(c || r)) % 40), now() - interval '4 minutes', now() - interval '4 minutes', 300
FROM unnest(ARRAY['vpc.vpcs','vpc.subnets','vpc.route_tables','vpc.internet_gateways','vpc.nat_gateways','vpc.endpoints','vpc.peering','vpc.transit_gateways','vpc.vpn','ec2.security_groups',
  'vpc.network_acls','ec2.network_interfaces','ec2.elastic_ips','elb.load_balancers','ec2.instances','autoscaling.groups','lambda.functions','ec2.images','ec2.volumes','ec2.snapshots',
  'rds.databases','ecs.clusters','eks.clusters','dynamodb.tables','efs.file_systems','backup.vaults','apigateway.apis','cloudwatch.alarms','accessanalyzer.findings','securityhub.findings',
  'guardduty.findings','inspector.findings','cloudtrail.trails','config.recorders','kms.keys','wafv2.web_acls','cloudtrail.events']) c
CROSS JOIN unnest(ARRAY['eu-north-1','eu-west-1']) r
UNION ALL
SELECT 'ab000000-0000-4000-8000-000000000001'::uuid, 'global', c, 'complete', 3, now() - interval '9 minutes', now() - interval '9 minutes', 500
FROM unnest(ARRAY['s3.buckets','route53.zones','cloudfront.distributions','re.resources','health.events','organizations.accounts','iam.authorization','iam.credentials','s3.security']) c
ON CONFLICT DO NOTHING;
UPDATE aws_coverage SET state = 'failed', count = NULL, last_success = NULL,
  error = 'SubscriptionRequiredException: The AWS Premium Support Subscription is required to use this service.'
  WHERE account_id = 'ab000000-0000-4000-8000-000000000001' AND collector = 'health.events';
UPDATE aws_coverage SET state = 'denied', count = NULL, last_success = NULL,
  missing_action = m.a,
  error = format('AccessDeniedException: User: arn:aws:sts::111122223333:assumed-role/OpsXReadOnly/i-0f9e0000000005 is not authorized to perform: %s on resource: * with an explicit deny in a service control policy', m.a)
  FROM (VALUES ('accessanalyzer.findings', 'access-analyzer:ListAnalyzers'), ('securityhub.findings', 'securityhub:GetFindings'), ('guardduty.findings', 'guardduty:ListDetectors'), ('inspector.findings', 'inspector2:ListFindings')) m(c, a)
  WHERE aws_coverage.account_id = 'ab000000-0000-4000-8000-000000000001' AND aws_coverage.collector = m.c;
UPDATE aws_coverage SET state = 'denied', count = NULL, last_success = NULL, missing_action = 'kms:ListKeys',
  error = 'AccessDeniedException: User: arn:aws:sts::111122223333:assumed-role/OpsXReadOnly/i-0f9e0000000005 is not authorized to perform: kms:ListKeys because no identity-based policy allows the kms:ListKeys action'
  WHERE account_id = 'ab000000-0000-4000-8000-000000000001' AND collector = 'kms.keys' AND region = 'eu-west-1';
UPDATE aws_coverage SET state = 'failed', error = 'ThrottlingException: Rate exceeded', last_success = now() - interval '3 hours'
  WHERE account_id = 'ab000000-0000-4000-8000-000000000001' AND collector = 'cloudtrail.events' AND region = 'eu-west-1';
UPDATE aws_coverage SET state = 'not_enabled', count = 0, note = 'No configuration recorder in this Region'
  WHERE account_id = 'ab000000-0000-4000-8000-000000000001' AND collector = 'config.recorders';
UPDATE aws_coverage SET state = 'partial', note = 'Snapshots shared from other accounts were skipped'
  WHERE account_id = 'ab000000-0000-4000-8000-000000000001' AND collector = 'ec2.snapshots' AND region = 'eu-west-1';

-- ---- Servers and recovery agents --------------------------------------------------------------------------------------
INSERT INTO servers (id, name, address, os, customer_id, environment, tags, aws_instance_id, source) VALUES
  ('5e000000-0000-4000-8000-0000000000a1', 'aster-splunk-01', '10.20.10.21', 'linux', 'a5000000-0000-4000-8000-000000000001', 'production', '{}', 'i-0a51000000a5e7', 'manual'),
  ('5e000000-0000-4000-8000-0000000000c1', 'cedar-splunk-01', '10.20.1.31', 'linux', 'c3000000-0000-4000-8000-000000000002', 'production', '{}', 'i-0c3d000000ced0', 'manual'),
  ('5e000000-0000-4000-8000-0000000000c2', 'cedar-app-02', '10.20.10.40', 'linux', 'c3000000-0000-4000-8000-000000000002', 'staging', '{}', NULL, 'manual'),
  ('5e000000-0000-4000-8000-0000000000f1', 'opsx-01', '10.20.10.5', 'linux', NULL, 'production', '{"ownership":"internal"}', 'i-0f9e0000000005', 'manual')
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE inv (sid uuid, doc jsonb);
INSERT INTO inv VALUES
('5e000000-0000-4000-8000-0000000000a1', '{"host":{"arch":"x86_64","cpus":4,"memoryBytes":17179869184,"os":{"pretty":"Ubuntu 24.04 LTS","family":"debian"},"provider":{"name":"aws"}},
  "mounts":[{"target":"/","source":"/dev/nvme0n1p1","fstype":"ext4","sizeBytes":41000000000,"usedBytes":17600000000,"network":false},{"target":"/data","source":"/dev/nvme1n1","fstype":"xfs","sizeBytes":536000000000,"usedBytes":402000000000,"network":false}],
  "apps":[{"adapter":"splunk","name":"Splunk Enterprise","support":"supported","home":"/opt/splunk","version":"9.4.1","bytes":38000000000,"paths":[{"path":"/opt/splunk/etc","role":"configuration"},{"path":"/data/splunk","role":"indexed data"}],"indexes":[{"name":"main","homePath":"/data/splunk/main/db","disabled":false},{"name":"aster_fw","homePath":"/data/splunk/aster_fw/db","disabled":false}],"hotBuckets":4,"warnings":[]}],
  "docker":{"reachable":false},"processes":[{"exe":"/usr/sbin/sshd","name":"sshd","user":"root","cwd":"/"}],"units":[],"candidates":[{"path":"/opt/aster-scripts","why":"application folder","bytes":48000000,"contains":[]}],
  "secrets":[{"class":"credential","path":"/opt/splunk/etc/auth/splunk.secret","why":"Splunk secret"}],"sizes":[],"notPortable":[{"path":"/etc/netplan","why":"network settings"}]}'),
('5e000000-0000-4000-8000-0000000000c1', '{"host":{"arch":"x86_64","cpus":8,"memoryBytes":34359738368,"os":{"pretty":"Ubuntu 24.04 LTS","family":"debian"},"provider":{"name":"aws"}},
  "mounts":[{"target":"/","source":"/dev/nvme0n1p1","fstype":"ext4","sizeBytes":52000000000,"usedBytes":46800000000,"network":false},{"target":"/data/hot","source":"/dev/nvme1n1","fstype":"xfs","sizeBytes":1070000000000,"usedBytes":610000000000,"network":false},{"target":"/data/cold","source":"/dev/nvme2n1","fstype":"xfs","sizeBytes":2140000000000,"usedBytes":1550000000000,"network":false}],
  "apps":[{"adapter":"splunk","name":"Splunk Enterprise","support":"supported","home":"/opt/splunk","version":"9.4.1","bytes":91000000000,"paths":[{"path":"/opt/splunk/etc","role":"configuration"},{"path":"/data/hot","role":"indexed data"},{"path":"/data/cold","role":"indexed data"}],"indexes":[{"name":"main","homePath":"/data/hot/main/db","coldPath":"/data/cold/main/colddb","disabled":false}],"hotBuckets":6,"warnings":[]}],
  "docker":{"reachable":true,"version":"27","containers":[{"name":"shop-web","image":"nginx:1.27","imageId":"sha256:a","project":"shop","service":"web","state":"running","mounts":[{"type":"bind","source":"/srv/shop/html","target":"/usr/share/nginx/html"}]},{"name":"shop-db","image":"postgres:16","imageId":"sha256:b","project":"shop","service":"db","state":"running","mounts":[{"type":"volume","name":"shop_pg","target":"/var/lib/postgresql/data"}]}],
    "volumes":[{"name":"shop_pg","mountpoint":"/var/lib/docker/volumes/shop_pg/_data","bytes":2400000000}],"projects":[{"name":"shop","workingDir":"/srv/shop","services":["web","db"]}],"images":[{"id":"sha256:a","tags":["nginx:1.27"],"digests":["nginx@sha256:x"]},{"id":"sha256:b","tags":["postgres:16"],"digests":["postgres@sha256:y"]}]},
  "processes":[{"exe":"/usr/bin/redis-server","name":"redis-server","user":"redis","cwd":"/var/lib/redis","ports":["6379/tcp"]}],"units":[],"candidates":[],"secrets":[{"class":"credential","path":"/root/.aws/credentials","why":"AWS credentials"}],"sizes":[{"path":"/var/lib/redis","bytes":120000000},{"path":"/srv/shop/html","bytes":5000000}],"notPortable":[]}'),
('5e000000-0000-4000-8000-0000000000c2', '{"host":{"arch":"arm64","cpus":2,"memoryBytes":4294967296,"os":{"pretty":"Debian 12","family":"debian"},"provider":{"name":"aws"}},
  "mounts":[{"target":"/","source":"/dev/nvme0n1p1","fstype":"ext4","sizeBytes":21000000000,"usedBytes":9100000000,"network":false}],
  "apps":[{"adapter":"postgresql","name":"PostgreSQL 16","support":"supported","home":"/var/lib/postgresql","version":"16.4","bytes":3100000000,"paths":[{"path":"/etc/postgresql","role":"configuration"},{"path":"/var/lib/postgresql/16/main","role":"data"}]}],
  "docker":{"reachable":false},"processes":[{"exe":"/opt/acme/bin/acmed","name":"acmed","user":"acme","cwd":"/opt/acme","ports":["9000/tcp"]},{"exe":"/usr/bin/mongod","name":"mongod","user":"mongodb","cwd":"/"}],
  "units":[{"unit":"acme.service","file":"/etc/systemd/system/acme.service","program":"/opt/acme/bin/acmed","workingDir":"/opt/acme","environmentFiles":["/etc/acme.env"]}],
  "candidates":[{"path":"/opt/acme","why":"application folder","bytes":740000000,"contains":[]}],"secrets":[],"sizes":[],"notPortable":[]}'),
('5e000000-0000-4000-8000-0000000000f1', '{"host":{"arch":"x86_64","cpus":2,"memoryBytes":8589934592,"os":{"pretty":"Ubuntu 24.04 LTS","family":"debian"},"provider":{"name":"aws"}},
  "mounts":[{"target":"/","source":"/dev/nvme0n1p1","fstype":"ext4","sizeBytes":82000000000,"usedBytes":31000000000,"network":false}],
  "apps":[],"docker":{"reachable":true,"version":"27","containers":[{"name":"grafana","image":"grafana/grafana:11","imageId":"sha256:g","project":"monitoring","service":"grafana","state":"running","mounts":[{"type":"volume","name":"grafana_data","target":"/var/lib/grafana"}]}],
    "volumes":[{"name":"grafana_data","mountpoint":"/var/lib/docker/volumes/grafana_data/_data","bytes":310000000}],"projects":[{"name":"monitoring","workingDir":"/srv/monitoring","services":["grafana"]}],"images":[{"id":"sha256:g","tags":["grafana/grafana:11"],"digests":[]}]},
  "processes":[],"units":[],"candidates":[],"secrets":[],"sizes":[],"notPortable":[]}');
INSERT INTO recovery_agents (server_id, connection_id, view_roles, enabled, agent_info, agent_info_at, discovery_state, discovered_at, inventory, updated_by)
SELECT sid, 'aa000000-0000-4000-8000-000000000002', '{engineer,soc_lead,admin}', true, '{"version":"0.7.0","exports":{"s3":true}}', now(), 'done', now() - interval '6 hours', doc, (SELECT id FROM users ORDER BY created_at LIMIT 1)
FROM inv ON CONFLICT DO NOTHING;

-- ---- Storage, key, schedules -------------------------------------------------------------------------------------------
INSERT INTO backup_storage (id, bucket, region, account_id, test_state, test_result, tested_at, test_data)
VALUES (true, 'opsx-backups-fixture-eun1', 'eu-north-1', '111122223333', 'passed',
  '{"checks":[{"name":"Bucket reachable","state":"ok","detail":"HeadBucket answered from eu-north-1"},{"name":"Versioning","state":"ok","detail":"Enabled"},{"name":"Object Lock","state":"ok","detail":"Governance, 30 days"},{"name":"Encryption","state":"ok","detail":"SSE-KMS by default"},{"name":"Public access","state":"ok","detail":"All four blocks on"},{"name":"Writer role","state":"ok","detail":"Can write, cannot delete versions"},{"name":"Reader role","state":"ok","detail":"Reads every test file back"},{"name":"Lifecycle","state":"warn","detail":"No rule for incomplete multipart uploads"}]}',
  now() - interval '3 days', false)
ON CONFLICT DO NOTHING;
INSERT INTO recovery_keys (name, public_key, role, created_by)
SELECT 'SOC lead, safe A', 'age1fixturefixturefixturefixturefixturefixturefixturefixtureqq', 'primary', (SELECT id FROM users ORDER BY created_at LIMIT 1)
WHERE NOT EXISTS (SELECT 1 FROM recovery_keys);
INSERT INTO backup_policies (name, scope, backup_type, schedule, keep_last, state, approved_by, approved_at, created_by, next_run_at, last_run_at)
SELECT n, s::jsonb, 'complete', sc::jsonb, k, st, u, now(), u, nx, lr FROM (SELECT id AS u FROM users ORDER BY created_at LIMIT 1) x,
(VALUES
  ('Nightly · customers', '{"level":"selection","selection":{"groups":["customer:a5000000-0000-4000-8000-000000000001","customer:c3000000-0000-4000-8000-000000000002"]}}', '{"kind":"daily","times":["02:00"],"tz":"Europe/Stockholm"}', 14, 'active', now() + interval '7 hours', now() - interval '17 hours'),
  ('Weekly · OpsX itself', '{"level":"selection","selection":{"opsx":true}}', '{"kind":"weekly","times":["03:30"],"weekdays":[7],"tz":"Europe/Stockholm"}', 8, 'active', now() + interval '2 days', now() - interval '5 days'),
  ('Every 6 h · Cedar shop database', '{"level":"selection","selection":{"targets":[{"serverId":"5e000000-0000-4000-8000-0000000000c1","key":"compose:shop"}]}}', '{"kind":"interval","everyHours":6,"tz":"UTC"}', 28, 'paused', NULL, now() - interval '3 days')
) v(n, s, sc, k, st, nx, lr)
WHERE NOT EXISTS (SELECT 1 FROM backup_policies);

-- ---- Part 4: one Splunk per customer plus a shared one, each on its registered server (TEST DATA ONLY) ---------------
-- Hosts end in .invalid: nothing is ever reached. They let every entry point (Splunk list, a customer's Environment, a
-- server, a problem) be checked to open the same Splunk workspace, and the AWS account (linked to Cedar only) to show
-- Aster's, Cedar's, OpsX's own and an unregistered instance each with its real owner instead of "Cedar".
INSERT INTO connections (id, name, kind, host, port, customer_id) VALUES
  ('5b000000-0000-4000-8000-0000000000a1', 'aster-splunk', 'splunk', 'aster-splunk.fixture.invalid', 8089, 'a5000000-0000-4000-8000-000000000001'),
  ('5b000000-0000-4000-8000-0000000000c1', 'cedar-splunk', 'splunk', 'cedar-splunk.fixture.invalid', 8089, 'c3000000-0000-4000-8000-000000000002'),
  ('5b000000-0000-4000-8000-0000000000f1', 'shared-search-hub', 'splunk', 'shared-hub.fixture.invalid', 8089, NULL)
ON CONFLICT DO NOTHING;
INSERT INTO splunk_config_access (splunk_connection_id, server_id, reader_connection_id, environment, view_roles, updated_by)
SELECT s, v, 'aa000000-0000-4000-8000-000000000002', 'lab', '{engineer,soc_lead,admin}', (SELECT id FROM users ORDER BY created_at LIMIT 1)
FROM (VALUES
  ('5b000000-0000-4000-8000-0000000000a1'::uuid, '5e000000-0000-4000-8000-0000000000a1'::uuid),
  ('5b000000-0000-4000-8000-0000000000c1'::uuid, '5e000000-0000-4000-8000-0000000000c1'::uuid)
) x(s, v)
ON CONFLICT DO NOTHING;
-- One open problem on Aster's Splunk with the automatic investigation OpsX recorded for it (TEST DATA ONLY), so the
-- playbook evidence can be checked where problems are listed (queue side panel, the problem page, Aster's Problems).
INSERT INTO issues (key, customer_id, connection_id, title, condition, evidence, explanation, opened_at, last_seen_at, investigation)
SELECT 'fixture:aster:wineventlog', 'a5000000-0000-4000-8000-000000000001', '5b000000-0000-4000-8000-0000000000a1',
  'Windows event logs stopped arriving', 'broken', 'fresh', 'No new events in index wineventlog from host ASTER-DC01 for 52 minutes; expected every 5.',
  now() - interval '52 minutes', now() - interval '2 minutes',
  jsonb_build_object('playbook', 'source_silent', 'title', 'Source Not Reporting', 'ranAt', to_char(now() - interval '50 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'conclusion', 'Only ASTER-DC01 stopped; the rest of index wineventlog still arrives and Splunk reports healthy. Most likely the forwarder on ASTER-DC01 (a hypothesis until an engineer confirms it).',
    'steps', jsonb_build_array(
      jsonb_build_object('name', 'Last event from ASTER-DC01', 'state', 'fail', 'detail', '52 minutes ago (expected every 5)'),
      jsonb_build_object('name', 'Rest of index wineventlog', 'state', 'ok', 'detail', '14 other hosts sent events in the last 15 minutes'),
      jsonb_build_object('name', 'Splunk health report', 'state', 'ok', 'detail', 'green'),
      jsonb_build_object('name', 'splunkd.log around the start', 'state', 'skip', 'detail', 'No splunkd.log lines matched the window')),
    'next', jsonb_build_array('Check the Splunk Universal Forwarder service on ASTER-DC01', 'Look for a firewall change between ASTER-DC01 and the indexer on port 9997'))
WHERE NOT EXISTS (SELECT 1 FROM issues WHERE key = 'fixture:aster:wineventlog' AND closed_at IS NULL);
COMMIT;
