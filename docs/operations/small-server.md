# The server crawls while OpsX builds

`opsxctl start` builds two images on the server, one after the other. The web one needs most: about 900 MB of memory, next to
what OpsX itself uses. Without enough memory Linux swaps or drops caches, and everything (SSH too) seems to hang.

**It's safe to stop the build:** press Ctrl+C. The running OpsX is replaced only after both images are ready. If nothing reacts,
reboot the instance; the containers come back by themselves.

1. Look: `free -h && df -h / && nproc`
2. No swap? Add 2 GB (it uses the existing disk, so it costs nothing). Needs 5 GB free on `/`:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

3. Run `cli/opsxctl start` again.

Still slow with swap: the instance is too small, or a burstable one (t2, t3, t4g) has used up its CPU credits: EC2 console ›
the instance › Monitoring › CPU credit balance. Wait until they recover, or choose a larger type (that costs more).

Undo the swap: `sudo swapoff /swapfile && sudo rm /swapfile`, and remove its line from `/etc/fstab`.
