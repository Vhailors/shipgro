#!/bin/sh
# ShipGro's scripted demo agent. It stands in for a coding agent in each engine role, runs no model and opens no
# connection, so a first run needs no account. The runner runs it in the same sandbox as Codex or Claude Code: the
# prompt arrives on standard input, the working directory is the change's copy of the repository, and everything it
# prints is its reply. Its first build leaves the description empty, so the tester fails once and the builder repairs it
# from the tester's verdict, as a real agent would.
set -eu
if [ "${1:-}" = "--version" ]; then
  echo "shipgro-scripted-agent 1"
  exit 0
fi
prompt=$(cat)
role=$(printf '%s\n' "$prompt" | sed -n 's/^Role: //p' | head -n 1)
description="Create an Acme account with your email address in under a minute."
case "$role" in
  planner)
    echo "1. Add a meta description to the head of index.html, right after its title."
    echo "2. Keep the rest of the page as it is."
    echo "3. Run check.sh, which needs a title and a description."
    ;;
  builder)
    if printf '%s\n' "$prompt" | grep -q '^Repair [0-9]* of [0-9]*'; then
      sed "s|<meta name=\"description\" content=\"\">|<meta name=\"description\" content=\"$description\">|" index.html > index.html.new
      mv index.html.new index.html
      echo "Repaired from the tester's verdict: the meta description in index.html now reads: $description"
    else
      awk '{ print } /<\/title>/ { print "    <meta name=\"description\" content=\"\">" }' index.html > index.html.new
      mv index.html.new index.html
      echo "Added a meta description tag to index.html after its title."
    fi
    ;;
  reviewer)
    if grep -q '<meta name="description"' index.html; then
      echo "index.html now carries a meta description tag after its title, as the plan asked, and nothing else changed."
      echo "VERDICT: pass"
    else
      echo "index.html still has no meta description."
      echo "VERDICT: fail"
    fi
    ;;
  tester)
    if sh check.sh 2>&1; then echo "VERDICT: pass"; else echo "VERDICT: fail"; fi
    ;;
  *)
    echo "Unknown role: $role"
    exit 1
    ;;
esac
