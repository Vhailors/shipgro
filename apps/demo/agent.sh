#!/bin/sh
# ShipGro's scripted demo agent. It stands in for a coding agent in each engine role, runs no model and opens no
# connection, so a first run needs no account. The runner runs it in the same sandbox as Codex or Claude Code: the
# prompt arrives on standard input, the working directory is the change's copy of the repository, and everything it
# prints is its reply.
set -eu
if [ "${1:-}" = "--version" ]; then
  echo "shipgro-scripted-agent 1"
  exit 0
fi
role=$(sed -n 's/^Role: //p' | head -n 1)
description="Create an Acme account with your email address in under a minute."
case "$role" in
  planner)
    echo "1. Add a meta description to the head of index.html, right after its title."
    echo "2. Keep the rest of the page as it is."
    echo "3. Run check.sh, which needs a title and a description."
    ;;
  builder)
    awk -v line="    <meta name=\"description\" content=\"$description\">" '{ print } /<\/title>/ { print line }' index.html > index.html.new
    mv index.html.new index.html
    echo "Added a meta description to index.html: $description"
    ;;
  reviewer)
    if grep -q '<meta name="description"' index.html; then
      echo "index.html now carries a meta description after its title, as the plan asked, and nothing else changed."
      echo "VERDICT: pass"
    else
      echo "index.html still has no meta description."
      echo "VERDICT: fail"
    fi
    ;;
  tester)
    if sh check.sh; then echo "VERDICT: pass"; else echo "VERDICT: fail"; fi
    ;;
  *)
    echo "Unknown role: $role"
    exit 1
    ;;
esac
