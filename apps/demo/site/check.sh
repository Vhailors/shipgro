#!/bin/sh
# The demo site's own check: the page has a title and a description for search results.
set -eu
grep -q '<title>[^<]' index.html || { echo "index.html has no title"; exit 1; }
grep -q '<meta name="description" content="[^"]' index.html || { echo "index.html has no description"; exit 1; }
echo "index.html has a title and a description"
