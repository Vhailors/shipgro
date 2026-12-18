# The runner's own image (compose.yaml), also used by the demo's API and Git server: Node 24 with Git (and its HTTP backend, for the demo's Git server), GNU tar and the
# Docker command-line client. Agent sandboxes and their egress proxies run in the pinned node:24-alpine image instead.
FROM node:24-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c
RUN apk add --no-cache git git-daemon tar docker-cli
