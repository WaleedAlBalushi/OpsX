#!/usr/bin/env bash
# OpsX backup storage set-up (ADR-0016 amendment 4). Run once in AWS CloudShell of the account that owns the bucket.
#
#   bash backup-storage.sh <bucket>             finds OpsX's role, shows the plan, asks once, applies, checks
#   bash backup-storage.sh <bucket> --review    shows the plan and the template, changes nothing
#   bash backup-storage.sh <bucket> <opsx-role-name-or-arn> [--review]   if OpsX's role can't be found
#
# OpsX's role is the one the OpsX connection command recorded (stack OpsX-Connect-*, parameter Principal).
# Makes three IAM roles OpsX's own role may assume (writer, reader, maintainer) and lets OpsX's role assume them, a
# bucket policy (TLS only; only the maintainer deletes backup data), and two lifecycle rules (exports/ after 7 days;
# unfinished uploads after 1 day). Never creates or deletes the bucket or its data. Refuses to replace a bucket policy
# or lifecycle rules OpsX didn't make. After applying it proves deletion protection with your own sign-in: it writes
# probe/cloudshell-deletion-check.txt and tries to delete it (AWS must refuse; OpsX's test removes it later).
# Undo: aws cloudformation delete-stack --stack-name OpsX-Backup-Storage (the lifecycle rules stay; remove them in S3).
set -euo pipefail

STACK=OpsX-Backup-Storage
B=${1:?usage: backup-storage.sh <bucket> [opsx-role] [--review]}
P=""; MODE=""
for a in "${@:2}"; do if [ "$a" = --review ]; then MODE=--review; else P=$a; fi; done
stop() { echo "Stopped: $*" >&2; exit 1; }

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)

# The bucket must exist in this account; the stack goes to the bucket's region.
REGION=$(aws s3api get-bucket-location --bucket "$B" --expected-bucket-owner "$ACCOUNT" --query LocationConstraint --output text 2>&1) \
  || stop "bucket $B not found in account $ACCOUNT ($REGION)"
[ "$REGION" = None ] && REGION=us-east-1

# OpsX's role: given, or found in the stacks the OpsX connection command made (bucket's region first, then all).
if [ -z "$P" ]; then
  find_in() { aws cloudformation describe-stacks --region "$1" --output text \
    --query "Stacks[?starts_with(StackName, 'OpsX-Connect-')].Parameters[?ParameterKey=='Principal'].ParameterValue" 2>/dev/null || true; }
  FOUND=$(find_in "$REGION")
  if [ -z "$FOUND" ]; then
    echo "Looking for OpsX's connection in every region…"
    for r in $(aws ec2 describe-regions --query 'Regions[].RegionName' --output text); do FOUND="$FOUND $(find_in "$r")"; done
  fi
  FOUND=$(tr -s ' \t' '\n' <<<"$FOUND" | grep -E '^arn:aws:iam::[0-9]{12}:role/' | sort -u || true)
  [ -n "$FOUND" ] || stop "no OpsX connection found in account $ACCOUNT. Run OpsX's connection command first, or add the role name: bash backup-storage.sh $B <role>"
  [ "$(wc -l <<<"$FOUND")" = 1 ] || stop "more than one OpsX role found; add the one to use: bash backup-storage.sh $B <role>"$'\n'"$FOUND"
  P=$FOUND
  echo "Found OpsX's role: $P"
fi
case "$P" in arn:aws:iam::*:role/*) ;; *) P="arn:aws:iam::$ACCOUNT:role/$P" ;; esac
[ "$(cut -d: -f5 <<<"$P")" = "$ACCOUNT" ] || stop "OpsX's role $P is in another account; the bucket's account must be OpsX's for now"
ROLE_NAME=${P##*/}
aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1 || stop "role $P not found in account $ACCOUNT"

# Never replace someone else's bucket policy or lifecycle rules.
if ! POL=$(aws s3api get-bucket-policy --bucket "$B" --query Policy --output text 2>&1); then
  grep -q NoSuchBucketPolicy <<<"$POL" || stop "can't read the bucket policy: $POL"
  POL=""
fi
[ -z "$POL" ] || grep -q OpsXBackup <<<"$POL" || stop "bucket $B already has a policy OpsX didn't make; merge it by hand"
if ! LC=$(aws s3api get-bucket-lifecycle-configuration --bucket "$B" --output json 2>&1); then
  grep -q NoSuchLifecycleConfiguration <<<"$LC" || stop "can't read the lifecycle rules: $LC"
  LC=""
fi
[ -z "$LC" ] || grep -q opsx-exports-expire <<<"$LC" || stop "bucket $B already has lifecycle rules OpsX didn't make; merge them by hand"

PAB=$(aws s3api get-public-access-block --bucket "$B" --query 'PublicAccessBlockConfiguration.[BlockPublicAcls,IgnorePublicAcls,BlockPublicPolicy,RestrictPublicBuckets]' --output text 2>/dev/null || echo unknown)
[ "$(tr -s '\t ' '\n' <<<"$PAB" | sort -u)" = True ] || echo "Warning: Block Public Access is not fully on for $B ($PAB)."

TEMPLATE=$(mktemp --suffix=.yaml)
trap 'rm -f "$TEMPLATE"' EXIT
cat > "$TEMPLATE" <<'YAML'
AWSTemplateFormatVersion: "2010-09-09"
Description: >-
  OpsX backup storage (ADR-0016 amendment 4): roles OpsX may assume for one S3 bucket, and its bucket policy.
  Deleting this stack removes the roles and the bucket policy, never the bucket or its data.
Parameters:
  Bucket:
    Type: String
    Description: The existing bucket for OpsX backups
  Principal:
    Type: String
    AllowedPattern: "arn:aws:iam::[0-9]{12}:role/.+"
    Description: The IAM role the OpsX server runs as
  PrincipalRoleName:
    Type: String
    Description: The same role's name (it gets the permission to assume the three roles)
Resources:
  # Lets OpsX's own role assume the three roles (and tag the writer and reader sessions). Nothing else.
  AssumePolicy:
    Type: AWS::IAM::Policy
    Properties:
      PolicyName: OpsXBackupAssume
      Roles: [!Ref PrincipalRoleName]
      PolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Sid: AssumeBackupRoles
            Effect: Allow
            Action: [sts:AssumeRole, sts:TagSession]
            Resource: [!GetAtt WriterRole.Arn, !GetAtt ReaderRole.Arn, !GetAtt MaintainerRole.Arn]

  # A source server's backup job. The session must be tagged with the customer's and server's OpsX ids (UUIDs);
  # the role then reaches only that server's folder. OpsX's session policy narrows it to one application.
  WriterRole:
    Type: AWS::IAM::Role
    Properties:
      RoleName: OpsXBackupWriter
      Description: "OpsX: one server's backup job (write; deletes only Restic lock files)"
      MaxSessionDuration: 3600
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Principal: { AWS: !Ref Principal }
            Action: [sts:AssumeRole, sts:TagSession]
            Condition:
              StringLike:
                aws:RequestTag/customer: "????????-????-????-????-????????????"
                aws:RequestTag/server: "????????-????-????-????-????????????"
      Policies:
        - PolicyName: OpsXBackupWrite
          PolicyDocument:
            Version: "2012-10-17"
            Statement:
              - Sid: ListOwnFolders
                Effect: Allow
                Action: s3:ListBucket
                Resource: !Sub "arn:aws:s3:::${Bucket}"
                Condition:
                  StringLike:
                    s3:prefix:
                      - !Sub "repos/${!aws:PrincipalTag/customer}/${!aws:PrincipalTag/server}/*"
                      - !Sub "exports/${!aws:PrincipalTag/customer}/${!aws:PrincipalTag/server}/*"
              - Sid: BucketRegion
                Effect: Allow
                Action: s3:GetBucketLocation
                Resource: !Sub "arn:aws:s3:::${Bucket}"
              - Sid: ReadWriteOwnFolders
                Effect: Allow
                Action: [s3:GetObject, s3:PutObject, s3:AbortMultipartUpload]
                Resource:
                  - !Sub "arn:aws:s3:::${Bucket}/repos/${!aws:PrincipalTag/customer}/${!aws:PrincipalTag/server}/*"
                  - !Sub "arn:aws:s3:::${Bucket}/exports/${!aws:PrincipalTag/customer}/${!aws:PrincipalTag/server}/*"
              - Sid: RemoveOwnLocks
                Effect: Allow
                Action: s3:DeleteObject
                Resource: !Sub "arn:aws:s3:::${Bucket}/repos/${!aws:PrincipalTag/customer}/${!aws:PrincipalTag/server}/*/locks/*"
      Tags: [{ Key: opsx:part, Value: backup-storage }]

  # A retrieval command or a download link: read-only, same tagging rule as the writer.
  ReaderRole:
    Type: AWS::IAM::Role
    Properties:
      RoleName: OpsXBackupReader
      Description: "OpsX: read one server's backups (retrieval, downloads)"
      MaxSessionDuration: 3600
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Principal: { AWS: !Ref Principal }
            Action: [sts:AssumeRole, sts:TagSession]
            Condition:
              StringLike:
                aws:RequestTag/customer: "????????-????-????-????-????????????"
                aws:RequestTag/server: "????????-????-????-????-????????????"
      Policies:
        - PolicyName: OpsXBackupRead
          PolicyDocument:
            Version: "2012-10-17"
            Statement:
              - Sid: ListOwnFolders
                Effect: Allow
                Action: s3:ListBucket
                Resource: !Sub "arn:aws:s3:::${Bucket}"
                Condition:
                  StringLike:
                    s3:prefix:
                      - !Sub "repos/${!aws:PrincipalTag/customer}/${!aws:PrincipalTag/server}/*"
                      - !Sub "exports/${!aws:PrincipalTag/customer}/${!aws:PrincipalTag/server}/*"
              - Sid: BucketRegion
                Effect: Allow
                Action: s3:GetBucketLocation
                Resource: !Sub "arn:aws:s3:::${Bucket}"
              - Sid: ReadOwnFolders
                Effect: Allow
                Action: s3:GetObject
                Resource:
                  - !Sub "arn:aws:s3:::${Bucket}/repos/${!aws:PrincipalTag/customer}/${!aws:PrincipalTag/server}/*"
                  - !Sub "arn:aws:s3:::${Bucket}/exports/${!aws:PrincipalTag/customer}/${!aws:PrincipalTag/server}/*"
      Tags: [{ Key: opsx:part, Value: backup-storage }]

  # OpsX itself: creates repositories, writes escrowed passwords, prunes, checks, measures usage, tests the storage.
  MaintainerRole:
    Type: AWS::IAM::Role
    Properties:
      RoleName: OpsXBackupMaintainer
      Description: "OpsX: repository upkeep (init, prune, check, usage, escrow)"
      MaxSessionDuration: 3600
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Principal: { AWS: !Ref Principal }
            Action: sts:AssumeRole
      Policies:
        - PolicyName: OpsXBackupMaintain
          PolicyDocument:
            Version: "2012-10-17"
            Statement:
              - Sid: Bucket
                Effect: Allow
                Action:
                  - s3:ListBucket
                  - s3:GetBucketLocation
                  - s3:ListBucketMultipartUploads
                  # read-only, for OpsX's storage test: policy, versioning, encryption, public access
                  - s3:GetBucketPolicy
                  - s3:GetBucketVersioning
                  - s3:GetEncryptionConfiguration
                  - s3:GetBucketPublicAccessBlock
                Resource: !Sub "arn:aws:s3:::${Bucket}"
              - Sid: OpsXFolders
                Effect: Allow
                Action: [s3:GetObject, s3:PutObject, s3:DeleteObject, s3:AbortMultipartUpload]
                Resource:
                  - !Sub "arn:aws:s3:::${Bucket}/repos/*"
                  - !Sub "arn:aws:s3:::${Bucket}/exports/*"
                  - !Sub "arn:aws:s3:::${Bucket}/escrow/*"
                  - !Sub "arn:aws:s3:::${Bucket}/probe/*"
                  - !Sub "arn:aws:s3:::${Bucket}/README.txt"
      Tags: [{ Key: opsx:part, Value: backup-storage }]

  BucketPolicy:
    Type: AWS::S3::BucketPolicy
    Properties:
      Bucket: !Ref Bucket
      PolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Sid: OpsXBackupTlsOnly
            Effect: Deny
            Principal: "*"
            Action: "s3:*"
            Resource: [!Sub "arn:aws:s3:::${Bucket}", !Sub "arn:aws:s3:::${Bucket}/*"]
            Condition: { Bool: { aws:SecureTransport: "false" } }
          # Protection against accidental deletion: nobody but the maintainer deletes backup data. Writers may still
          # remove Restic lock files. Lifecycle expiry is not a request and is not affected.
          - Sid: OpsXBackupOnlyMaintainerDeletes
            Effect: Deny
            Principal: "*"
            Action: [s3:DeleteObject, s3:DeleteObjectVersion]
            NotResource: !Sub "arn:aws:s3:::${Bucket}/repos/*/locks/*"
            Condition:
              ArnNotEquals: { aws:PrincipalArn: !GetAtt MaintainerRole.Arn }
Outputs:
  WriterRole: { Value: !GetAtt WriterRole.Arn }
  ReaderRole: { Value: !GetAtt ReaderRole.Arn }
  MaintainerRole: { Value: !GetAtt MaintainerRole.Arn }
YAML

LIFECYCLE='{"Rules":[
 {"ID":"opsx-exports-expire","Status":"Enabled","Filter":{"Prefix":"exports/"},"Expiration":{"Days":7}},
 {"ID":"opsx-abort-unfinished-uploads","Status":"Enabled","Filter":{"Prefix":""},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'

cat <<EOF

OpsX backup storage set-up
  Account  $ACCOUNT    Region $REGION    Bucket $B
  OpsX role  $P  (gets one permission: assume the three roles below)

  Stack $STACK makes:
    - role OpsXBackupWriter      a server's backup job: its own folder only, deletes only Restic lock files
    - role OpsXBackupReader      retrieval and download links: read its own folder only
    - role OpsXBackupMaintainer  OpsX's upkeep: init, prune, check, usage, escrow
    - bucket policy              HTTPS only; only OpsXBackupMaintainer may delete backup data
  Lifecycle rules: exports/ deleted after 7 days; unfinished uploads removed after 1 day.
  Nothing is created or deleted in the bucket. IAM roles and bucket policies cost nothing.
EOF

if [ "$MODE" = --review ]; then
  printf '\n--- CloudFormation template ---\n'; cat "$TEMPLATE"
  printf '\n--- Lifecycle rules ---\n%s\n' "$LIFECYCLE"
  exit 0
fi

read -r -p "Apply? [y/N] " yes
[ "$yes" = y ] || [ "$yes" = Y ] || stop "nothing changed"

aws cloudformation deploy --region "$REGION" --stack-name "$STACK" --template-file "$TEMPLATE" \
  --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset \
  --tags opsx:part=backup-storage --parameter-overrides "Bucket=$B" "Principal=$P" "PrincipalRoleName=$ROLE_NAME"
aws s3api put-bucket-lifecycle-configuration --bucket "$B" --lifecycle-configuration "$LIFECYCLE"

echo
echo "Roles:"
aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text

# Deletion protection, with your own (admin) sign-in: AWS must refuse to delete backup data for anyone but OpsX's upkeep.
echo
echo "Checking deletion protection with your own sign-in…"
K=probe/cloudshell-deletion-check.txt
aws s3api put-object --bucket "$B" --key "$K" --body /dev/null >/dev/null
if OUT=$(aws s3api delete-object --bucket "$B" --key "$K" 2>&1); then
  echo "FAILED: AWS let you delete $K. The bucket policy is not in force; check stack $STACK." >&2; exit 1
elif grep -q AccessDenied <<<"$OUT"; then
  echo "OK: AWS refused to delete $K (only OpsXBackupMaintainer may delete). OpsX's storage test removes it."
else
  echo "Unclear: $OUT" >&2; exit 1
fi
echo
echo "Done. Next, in OpsX: Recovery > Backup storage (S3) > bucket $B > Save and test."
