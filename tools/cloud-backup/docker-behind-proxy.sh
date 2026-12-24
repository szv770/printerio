#!/bin/sh
# Used by setup.sh and the tests only when HTTPS_PROXY is set (a cloud sandbox): image builds then need the host network
# and the proxy settings. On a normal machine it is not used.
if [ "$1" = build ]; then
  shift
  exec docker build --network host --build-arg HTTP_PROXY="${HTTP_PROXY:-$HTTPS_PROXY}" --build-arg HTTPS_PROXY="$HTTPS_PROXY" "$@"
fi
exec docker "$@"
