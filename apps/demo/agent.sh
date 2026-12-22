#!/bin/sh
# ShipGro's scripted demo agent. It stands in for a coding agent in each engine role, runs no model and opens no
# connection, so a first run needs no account. The runner runs it in the same sandbox as Codex or Claude Code: the
# prompt arrives on standard input, the working directory is the change's copy of the repository, and everything it
# prints is its reply. It knows the demo's five changes by title. Its first build of the page description leaves it
# empty, so the tester fails once and the builder repairs it from the tester's verdict, as a real agent would.
set -eu
if [ "${1:-}" = "--version" ]; then
  echo "shipgro-scripted-agent 1"
  exit 0
fi
prompt=$(cat)
role=$(printf '%s\n' "$prompt" | sed -n 's/^Role: //p' | head -n 1)
change=$(printf '%s\n' "$prompt" | sed -n 's/^Change: //p' | head -n 1)
# The line after the role is its work; these two openings ask for the project without the change.
case "$(printf '%s\n' "$prompt" | sed -n 2p)" in
  "The working directory is the project with this change taken out."*|"Finish taking this change out"*|"Review the removal"*) without=yes ;;
  *) without=no ;;
esac
description="Create an Acme account with your email address in under a minute."
case "$change" in
  "Fit the signup page to phones") plan="Add a viewport tag to the head of index.html, right after its charset." added='<meta name="viewport"' ;;
  "Say when the account is ready") plan="Add a line under the signup form of index.html that says when the account is ready." added='Your account is ready' ;;
  "Mention the free plan in search results") plan="Name the free plan in the description of index.html." added='free Acme account' ;;
  "Take all six digits of the code") plan="Let the code field of index.html take six digits; it stops at five." added='maxlength="6"' ;;
  *) plan="Add a meta description to the head of index.html, right after its title." added='<meta name="description"' ;;
esac
save() { cat > index.html.new && mv index.html.new index.html; }
verdict() { if [ "$1" = 0 ]; then echo "VERDICT: pass"; else echo "VERDICT: fail"; fi; }
case "$role" in
  planner)
    echo "1. $plan"
    echo "2. Keep the rest of the page as it is."
    echo "3. Run check.sh."
    ;;
  builder)
    if [ "$without" = yes ]; then
      sed -e '/^<<<<<<< /,/^>>>>>>> /d' -e '/<meta name="description"/d' index.html | save
      echo "Took the meta description out of index.html, with the later rewording of it, and kept everything else."
    else
      case "$change" in
        "Fit the signup page to phones")
          awk '{ print } /<meta charset=/ { print "    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" }' index.html | save ;;
        "Say when the account is ready")
          awk '{ print } /<\/form>/ && !said { said = 1; print "    <p>Your account is ready as soon as you confirm your email address.</p>" }' index.html | save ;;
        "Mention the free plan in search results")
          sed 's|content="Create an Acme account|content="Create a free Acme account|' index.html | save ;;
        "Take all six digits of the code")
          sed 's|maxlength="5"|maxlength="6"|' index.html | save ;;
        *)
          if printf '%s\n' "$prompt" | grep -q '^Repair [0-9]* of [0-9]*'; then
            sed "s|<meta name=\"description\" content=\"\">|<meta name=\"description\" content=\"$description\">|" index.html | save
            echo "Repaired from the tester's verdict: the meta description in index.html now reads: $description"
            exit 0
          fi
          awk '{ print } /<\/title>/ { print "    <meta name=\"description\" content=\"\">" }' index.html | save ;;
      esac
      echo "Done in index.html: $plan"
    fi
    ;;
  reviewer)
    if [ "$without" = yes ]; then
      if grep -q "$added" index.html || grep -q '^<<<<<<<\|^=======\|^>>>>>>>' index.html; then failed=1; else failed=0; fi
      [ "$failed" = 0 ] && echo "Nothing of the change is left in index.html and no conflict marker remains." || echo "index.html still holds part of the change."
    else
      if grep -q "$added" index.html; then failed=0; else failed=1; fi
      [ "$failed" = 0 ] && echo "index.html holds what the plan asked for, and nothing else changed." || echo "index.html does not hold what the plan asked for."
    fi
    verdict "$failed"
    ;;
  tester)
    failed=0
    sh check.sh 2>&1 || failed=1
    if [ "$without" = yes ] && grep -q "$added" index.html; then
      echo "index.html still holds the change."
      failed=1
    fi
    verdict "$failed"
    ;;
  *)
    echo "Unknown role: $role"
    exit 1
    ;;
esac
