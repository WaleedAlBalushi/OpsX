# Test kit · throwaway checks only

Never run these against OpsX in use, the lab or `~/splunk-lab`. They create a separate OpsX stack and talk to a
temporary local Splunk with generated test events, and `stack.sh down` removes only what they created.
Copy them to a scratch folder and set `KIT` to that folder. See `../HANDOFF.md` §7.
