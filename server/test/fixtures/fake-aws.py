#!/usr/bin/env python3
# A stand-in for the AWS CLI, for connect.test.ts only. Keeps its world in $FAKE_STATE/world.json and logs every call.
import json
import os
import pathlib
import sys

S = pathlib.Path(os.environ["FAKE_STATE"])
W = json.loads((S / "world.json").read_text())
OLD = json.loads(json.dumps(W))
a = sys.argv[1:]
with (S / "calls").open("a") as f:
    f.write(" ".join(x if len(x) < 300 else x[:60] + "..." for x in a) + "\n")


def arg(name, many=False):
    if name not in a:
        return [] if many else None
    rest = a[a.index(name) + 1:]
    end = next((i for i, x in enumerate(rest) if x.startswith("--")), len(rest))
    return rest[:end] if many else rest[0]


def fail(code):
    sys.stderr.write("An error occurred (%s) when calling the operation\n" % code)
    sys.exit(254)


def save():
    # The script makes some calls in parallel: never leave a half-written world, and never rewrite it for a read.
    if W != OLD:
        t = S / ("world.%d" % os.getpid())
        t.write_text(json.dumps(W))
        t.replace(S / "world.json")


def out(v):
    save()
    print(json.dumps(v))
    sys.exit(0)


op, region = " ".join(a[:2]), arg("--region")
name = arg("--name") or arg("--role-name") or arg("--instance-profile-name")
docs = W["docs"] if "docs" in W else W.setdefault("docs", {})
# The backup storage stack (OpsX-Backup-Storage) and S3: buckets = {name: region}, bpolicy / lifecycle per bucket.
if arg("--stack-name") == "OpsX-Backup-Storage":
    if op == "cloudformation describe-stacks":
        fail("ValidationError: does not exist") if "bstack" not in W else out({"Stacks": [{"StackStatus": "UPDATE_COMPLETE", "Parameters": [dict(zip(("ParameterKey", "ParameterValue"), p.split("=", 1))) for p in W["bstack"]]}]})
    if op == "cloudformation get-template":
        out({"TemplateBody": W.get("btemplate")})
    if op == "cloudformation deploy":
        W["bstack"] = arg("--parameter-overrides", True)
        W["btemplate"] = pathlib.Path(arg("--template-file")).read_text()
        bucket = dict(p.split("=", 1) for p in W["bstack"])["Bucket"]
        W.setdefault("bpolicy", {})[bucket] = '{"Statement":[{"Sid":"OpsXBackupTlsOnly"},{"Sid":"OpsXBackupOnlyMaintainerDeletes"}]}'
        out({})
    if op == "cloudformation delete-stack":
        W.pop("bstack", None)
        out({})
# The management roles (OpsX-Manage-<tag>): their own stack.
if (arg("--stack-name") or "").startswith("OpsX-Manage-"):
    if op == "cloudformation describe-stacks":
        fail("ValidationError: does not exist") if "mstack" not in W else out({"Stacks": [{"StackStatus": "UPDATE_COMPLETE", "Parameters": [dict(zip(("ParameterKey", "ParameterValue"), p.split("=", 1))) for p in W["mstack"]]}]})
    if op == "cloudformation get-template":
        out({"TemplateBody": json.loads(W["mtemplate"])})
    if op == "cloudformation deploy":
        W["mstack"] = arg("--parameter-overrides", True)
        W["mtemplate"] = pathlib.Path(arg("--template-file")).read_text()
        out({})
bucket = arg("--bucket")
if op == "s3api list-buckets":
    out({"Buckets": [{"Name": n} for n in W.get("buckets", {})]})
if op == "s3api get-bucket-location":
    r = W.get("buckets", {}).get(bucket) or fail("NoSuchBucket")
    out({"LocationConstraint": None if r == "us-east-1" else r})
if op == "s3api get-bucket-policy":
    p = W.get("bpolicy", {}).get(bucket)
    out({"Policy": p}) if p else fail("NoSuchBucketPolicy")
if op == "s3api get-bucket-lifecycle-configuration":
    lc = W.get("lifecycle", {}).get(bucket)
    out({"Rules": lc}) if lc else fail("NoSuchLifecycleConfiguration")
if op == "s3api put-bucket-lifecycle-configuration":
    W.setdefault("lifecycle", {})[bucket] = json.loads(arg("--lifecycle-configuration"))["Rules"]
    out({})
if op == "s3api get-bucket-versioning":
    v = W.get("versioning", {}).get(bucket)
    out({"Status": v} if v else {})
if op == "s3api put-bucket-versioning":
    W.setdefault("versioning", {})[bucket] = arg("--versioning-configuration").split("=", 1)[1]
    out({})
if op == "s3api get-public-access-block":
    out({"PublicAccessBlockConfiguration": {k: True for k in ("BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets")}})
if op == "s3api put-object":
    if arg("--body") and not os.path.isfile(arg("--body")):  # as the real CLI: a path to a regular file only
        sys.stderr.write("\nError parsing parameter '--body': Blob values must be a path to a file.\n")
        sys.exit(252)
    W.setdefault("objects", []).append(bucket + "/" + arg("--key"))
    out({"ETag": "x"})
if op == "s3api delete-object":
    if "OpsXBackup" in W.get("bpolicy", {}).get(bucket, ""):
        fail("AccessDenied")
    W["objects"].remove(bucket + "/" + arg("--key"))
    out({})
if op == "sts get-caller-identity":
    out({"Account": W["account"]})
if op == "ec2 describe-regions":
    out({"Regions": [{"RegionName": "eu-north-1"}, {"RegionName": "us-east-1"}]})
if op == "ec2 describe-instances":
    def shown(i):
        i = dict(i, Tags=i.get("Tags", []) + ([{"Key": "opsx-enroll", "Value": "allowed"}] if i["InstanceId"] in W.get("tagged", []) else []))
        return dict(i, IamInstanceProfile={"Arn": "arn:aws:iam::1:instance-profile/" + i["profile"]}) if i.get("profile") else i
    out({"Reservations": [{"Instances": [shown(i) for i in W["instances"] if i["region"] == region]}]})
if op == "ec2 associate-iam-instance-profile":
    i = next(x for x in W["instances"] if x["InstanceId"] == arg("--instance-id"))
    i["profile"] = arg("--iam-instance-profile").split("=")[1]
    if i["profile"].startswith("OpsX-Managed"):
        W["online"].append(i["InstanceId"])
    out({})
if op == "ec2 create-tags":
    W.setdefault("tagged", []).extend(arg("--resources", True))
    out({})
if op == "ec2 describe-security-groups":
    out({"SecurityGroups": [{"GroupId": g, "IpPermissions": W.get("rules", {}).get(g, [])} for g in arg("--group-ids", True)]})
if op == "ec2 authorize-security-group-ingress":
    W.setdefault("rules", {}).setdefault(arg("--group-id"), []).extend(json.loads(arg("--ip-permissions")))
    out({})
if op in ("iam get-role", "iam get-instance-profile"):
    if name not in W["roles"]:
        fail("NoSuchEntity")
    role = {"RoleName": name, "Arn": "arn:aws:iam::%s:role/%s" % (W["account"], name)}
    out({"Role": role} if op == "iam get-role" else {"InstanceProfile": {"Roles": [role]}})
if op in ("iam create-role", "iam create-instance-profile"):
    W["roles"].append(name)
    out({})
if op == "iam put-role-policy":
    W.setdefault("policies", {})[name + "/" + arg("--policy-name")] = json.loads(arg("--policy-document"))
    out({})
if op == "iam get-role-policy":
    pol = W.get("policies", {}).get(name + "/" + arg("--policy-name"))
    out({"PolicyDocument": pol}) if pol else fail("NoSuchEntity")
if op == "cloudformation get-template":
    out({"TemplateBody": W.get("template")})
if op == "ssm get-document":
    out({"Content": docs[name]["content"]}) if name in docs else fail("InvalidDocument")
if op in ("ssm create-document", "ssm update-document"):
    docs[name] = {"content": pathlib.Path(arg("--content")[7:]).read_text(), "tag": docs.get(name, {}).get("tag") or (arg("--tags") or "=").split("Value=")[-1]}
    out({"DocumentDescription": {"DocumentVersion": "2"}})
if op == "ssm list-tags-for-resource":
    d = docs.get(arg("--resource-id"))
    out({"TagList": [{"Key": "opsx:instance", "Value": d["tag"]}]} if d else {})
if op == "ssm describe-instance-information":
    out({"InstanceInformationList": [{"InstanceId": i} for i in W["online"]]})
if op == "ssm send-command":
    i, doc, word = arg("--instance-ids"), arg("--document-name"), json.loads(arg("--parameters"))["commandLine"][0].strip("'")
    if doc not in docs or i not in W.get("tagged", []):
        fail("InvalidDocument")
    W["last"] = "OPSXINSTALL1 %s have=%s want=x\nsplunk=%s\n%s" % (doc, W.get("have", {}).get(doc, "none"), "yes" if i in W["splunk"] else "no", "OPSXLINK1.abc" if i in W.get("linked", []) else "") if word == "check" else "ok"
    out({"Command": {"CommandId": "c-1"}})
if op == "ssm get-command-invocation":
    out({"Status": "Success", "StandardOutputContent": W["last"], "StandardErrorContent": ""})
if op == "ssm start-session":
    W.setdefault("linked", []).append(arg("--target"))
    out({})
if op == "ssm put-parameter":
    W.setdefault("reports", []).append(arg("--value"))
    out({})
if op == "cloudformation describe-stacks":
    if W.get("rolledBack"):
        out({"Stacks": [{"StackStatus": "ROLLBACK_COMPLETE"}]})
    fail("ValidationError: does not exist") if "stack" not in W else out({"Stacks": [{"StackStatus": "CREATE_COMPLETE", "Parameters": [dict(zip(("ParameterKey", "ParameterValue"), p.split("=", 1))) for p in W["stack"]]}]})
if op == "cloudformation delete-stack":
    W["rolledBack"] = False
    out({})
if op == "cloudformation deploy":
    if W.pop("failDeploy", False):
        W["rolledBack"] = True
        save()
        fail("Failed to create/update the stack")
    W["stack"] = arg("--parameter-overrides", True)
    W["template"] = json.loads(pathlib.Path(arg("--template-file")).read_text())
    out({})
out({})
