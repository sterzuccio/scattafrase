# Test tooling only (qualification of the optional systemd unit):
# node:24-bookworm with systemd as PID 1. Never a distribution format.
FROM node:24-bookworm
RUN apt-get update -qq \
  && apt-get install -y -qq --no-install-recommends systemd systemd-sysv curl > /dev/null \
  && rm -rf /var/lib/apt/lists/*
STOPSIGNAL SIGRTMIN+3
CMD ["/lib/systemd/systemd"]
