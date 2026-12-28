#!/usr/bin/env bash
# Make the hex files of the micro:bit (UART) program with the command line tool of MakeCode.
# MakeCode itself, in the version of mkc.json, and pxt-jtbricktiles, at the commit in pxt.json, are downloaded.
set -euo pipefail

folder="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/jtbricktiles-uart"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

for version in v1 v2; do
    # The hex of v1 is for both the V1 and the V2; that of v2 is for the V2 only.
    if [ "$version" == "v1" ]; then built="binary.hex"; else built="mbcodal-binary.hex"; fi
    cp -R -- "$folder/$version" "$work/$version"
    echo "Building jtbricktiles-uart-$version..."
    if ! (cd -- "$work/$version" && npx --yes makecode@1.3.6 build) > "$work/$version.log" 2>&1 ||
       [ ! -s "$work/$version/built/$built" ]; then
        cat "$work/$version.log" >&2
        echo "Error: Could not build jtbricktiles-uart-$version." >&2
        exit 1
    fi
    grep 'using editor' "$work/$version.log"
    if [ "$version" == "v1" ]; then grep -a -m1 'total bytes' "$work/$version/built/mbdal-binary.asm"; fi
done
# Replace the files only when both were made.
for version in v1 v2; do
    if [ "$version" == "v1" ]; then built="binary.hex"; else built="mbcodal-binary.hex"; fi
    cp -- "$work/$version/built/$built" "$folder/jtbricktiles-uart-$version.hex"
done
echo "The hex files were written to $folder."
