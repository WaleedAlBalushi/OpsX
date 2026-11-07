# Throwaway test events for the temporary Splunk only. 48h backfill, 5-min spacing; hostC has a 45-min gap 3h ago.
import json, random, sys, time, urllib.request, ssl
tok = open(sys.argv[1]).read().strip(); now = time.time(); hours = float(sys.argv[2]) if len(sys.argv) > 2 else 48
hosts = {"lab-dc01": ["WinEventLog:Security", "WinEventLog:System"], "lab-web01": ["access_combined", "linux_secure"],
         "lab-fw01": ["pan:traffic", "pan:threat"], "lab-db01": ["linux_secure", "syslog"]}
batch = []
t = now - hours * 3600
stop = now - (float(sys.argv[3]) * 3600 if len(sys.argv) > 3 and float(sys.argv[3]) > 0 else 0)
while t < stop:
    for h, sts in hosts.items():
        if h == "lab-fw01" and now - 3 * 3600 - 2700 < t < now - 3 * 3600: continue
        for st in sts:
            if len(sys.argv) > 4 and f"{h}|{st}" == sys.argv[4]: continue
            for _ in range(random.randint(2, 4) if len(sys.argv) > 3 and float(sys.argv[3]) > 0 else random.randint(3, 8)):
                batch.append(json.dumps({"time": t + random.random() * 290, "host": h, "sourcetype": st, "index": "opsx_lab", "source": "check", "event": f"test event {st} {h} {random.randint(1,99999)}"}))
    t += 300
ctx = ssl._create_unverified_context()
for i in range(0, len(batch), 2000):
    r = urllib.request.Request("https://127.0.0.1:8088/services/collector/event", data="\n".join(batch[i:i+2000]).encode(), headers={"Authorization": f"Splunk {tok}"})
    urllib.request.urlopen(r, context=ctx).read()
print(len(batch), "events")
