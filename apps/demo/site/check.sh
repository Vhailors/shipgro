#!/bin/sh
# The demo site's own check: the page has a title, and its description for search results, when it has one, says something.
set -eu
grep -q '<title>[^<]' index.html || { echo "index.html has no title"; exit 1; }
if grep -q '<meta name="description" content=""' index.html; then echo "index.html has an empty description"; exit 1; fi
if grep -q '^<<<<<<<\|^=======\|^>>>>>>>' index.html; then echo "index.html holds a conflict marker"; exit 1; fi
echo "index.html passes its checks"
