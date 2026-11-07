# Fresh test events for the temporary Splunk: last 3 min, all hosts except lab-web01|access_combined.
docker exec opsx-v2-check-splunk sh -c '/opt/splunk/bin/splunk cmd python3 /tmp/hec.py /tmp/.hec 0.05 0 "lab-web01|access_combined"' 2>/dev/null | tail -1
