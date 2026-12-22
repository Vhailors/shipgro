#!/bin/sh
# ShipGro's scripted demo agent. It stands in for a coding agent in each engine role, runs no model and opens no
# connection, so a first run needs no account. The runner runs it in the same sandbox as Codex or Claude Code: the
# prompt arrives on standard input, the working directory is the change's copy of the repository, and everything it
# prints is its reply. It knows the demo's five changes by title. Its first build of the page description leaves it
# empty, so the tester fails once and the builder repairs it from the tester's verdict, as a real agent would. That repair
# runs too long for a search result, which no check covers: the failure report predicts it and its script shows it. The
# report on the code field names a failure no sandbox can test, which Tend asks about once that change is live.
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
long="$description Type your name and your email address, enter the code from our message, and use your new account right away on any device."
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
            if printf '%s\n' "$prompt" | grep -q '^Repair .*: a predicted failure happened'; then cause="the predicted failure"; else cause="the tester's verdict" description=$long; fi
            sed "s|<meta name=\"description\" content=\"[^\"]*\">|<meta name=\"description\" content=\"$description\">|" index.html | save
            echo "Repaired from $cause: the meta description in index.html now reads: $description"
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
  forecaster)
    case "$change" in
      "Describe the signup page for search results")
      cat <<'REPORT'
{"scenarios": [
{"failure": "Search results cut the description off in the middle of a sentence.", "trigger": "The description has more than 160 characters.", "signal": "The search result ends in three dots within a week.", "script": "text=$(awk -F'\"' '/<meta name=\"description\"/ { print $4 }' index.html)\n[ -n \"$text\" ] || exit 3\necho \"The description has ${#text} characters.\"\n[ ${#text} -le 160 ] || exit 10"},
{"failure": "Search engines read an older description instead of the new one.", "trigger": "The page already had a description when this one was added.", "signal": "The search result still shows the old text after two weeks.", "script": "count=$(grep -c '<meta name=\"description\"' index.html)\n[ \"$count\" -ge 1 ] || exit 3\necho \"The page has $count description.\"\n[ \"$count\" -eq 1 ] || exit 10"},
{"failure": "Fewer people open the page from search than before.", "trigger": "Search engines show this description in place of text they picked themselves.", "signal": "Visits from search fall by a third within 14 days.", "script": null}
]}
REPORT
      ;;
      "Take all six digits of the code")
      cat <<'REPORT'
{"scenarios": [
{"failure": "People who come back to the code field still cannot finish.", "trigger": "The code in their message expired while the field took only five digits.", "signal": "More than two people write to support about an expired code within 7 days.", "script": null}
]}
REPORT
      ;;
      *)
      cat <<'REPORT'
{"scenarios": [
{"failure": "The page no longer passes its own check once this ships.", "trigger": "The check runs on the page exactly as this change leaves it.", "signal": "The commit check fails on the first commit after the merge.", "script": "sh check.sh || exit 10"}
]}
REPORT
      ;;
    esac
    ;;
  *)
    echo "Unknown role: $role"
    exit 1
    ;;
esac
