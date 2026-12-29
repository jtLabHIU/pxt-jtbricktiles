#!/usr/bin/env bash
# Make the hex files of the micro:bit programs with the command line tool of MakeCode.
#   build.sh [uart|gatt]   make the files of one program, or of both without an argument
# MakeCode itself, in the version of mkc.json, and pxt-jtbricktiles, at the commit in pxt.json, are downloaded.
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
case "$#:${1:-}" in
    0:) programs=(uart gatt) ;;
    1:uart|1:gatt) programs=("$1") ;;
    *) echo "usage: build.sh [uart|gatt]" >&2; exit 1 ;;
esac
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

# Copy the MakeCode project of a program for one version of the micro:bit.
prepare_project() {
    local program="$1" version="$2" folder="$root/jtbricktiles-$1" project="$3"
    if [ "$program" == "uart" ]; then
        cp -R -- "$folder/$version" "$project"
        return
    fi
    # The two GATT programs share their settings and differ in the source and the name.
    mkdir -- "$project"
    cp -- "$folder/mkc.json" "$folder/README.md" "$project/"
    sed "s/\"name\": \"jtbricktiles-gatt\"/\"name\": \"jtbricktiles-gatt-$version\"/" "$folder/pxt.json" > "$project/pxt.json"
    if [ "$version" == "v1" ]; then cp -- "$folder/main-v1.ts" "$project/main.ts"
    else cp -- "$folder/main.ts" "$project/main.ts"; fi
}

# Build a MakeCode project and leave its hex in the given file.
build_project() {
    local name="$1" project="$2" hex="$3" log="$2.log" notices="$4" built editor
    echo "Building $name..."
    if ! (cd -- "$project" && npx --yes makecode@1.3.6 build) > "$log" 2>&1; then
        cat "$log" >&2
        echo "Error: Could not build $name." >&2
        return 1
    fi
    # A project for the V2 only has no hex for both.
    built="$project/built/binary.hex"
    if grep -q '"mbdal"' "$project/pxt.json"; then built="$project/built/mbcodal-binary.hex"; fi
    if [ ! -s "$built" ]; then
        cat "$log" >&2
        echo "Error: The hex of $name was not made." >&2
        return 1
    fi
    # Refuse a version of MakeCode other than that of the notices, which has not been checked on a micro:bit.
    editor="$(sed -n 's/^using editor: .* v\([0-9][0-9.]*\).*$/\1/p' "$log")"
    if [ -z "$editor" ] || ! grep -F "| \`$name.hex\`" "$notices" | grep -qF "makecode.microbit.org $editor（"; then
        echo "Error: $name was built with MakeCode ${editor:-(unknown version)}, which is not the version in $notices." >&2
        echo "Update the table and the licenses there first, and check the new hex on a micro:bit." >&2
        return 1
    fi
    echo "  MakeCode $editor"
    # Show the space left on a V1.
    if [[ "$name" == *-v1 ]]; then grep -a -m1 'total bytes' "$project/built/mbdal-binary.asm"; fi
    mv -- "$built" "$hex"
}

for program in "${programs[@]}"; do
    for version in v1 v2; do
        name="jtbricktiles-$program-$version"
        prepare_project "$program" "$version" "$work/$name"
        build_project "$name" "$work/$name" "$work/$name.hex" "$root/jtbricktiles-$program/THIRD_PARTY_NOTICES.md" || exit 1
    done
done

# Replace the files only when all were made.
for program in "${programs[@]}"; do
    for version in v1 v2; do
        name="jtbricktiles-$program-$version"
        cp -- "$work/$name.hex" "$root/jtbricktiles-$program/$name.hex"
        echo "Wrote $root/jtbricktiles-$program/$name.hex"
    done
done
