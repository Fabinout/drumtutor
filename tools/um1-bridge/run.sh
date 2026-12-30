#!/bin/sh
# Lance le pont USB → MIDI de l'interface Roland UM-1 (macOS uniquement).
# Compile le pont au premier lancement, puis le relance s'il s'arrête
# (interface débranchée, Mac en veille…). Sans UM-1 branchée, attend en silence.
cd "$(dirname "$0")" || exit 0
[ "$(uname)" = "Darwin" ] || { echo "Pont UM-1 : macOS uniquement, ignoré."; exec sleep 2147483647; }
if [ ! -x um1-bridge ] || [ main.swift -nt um1-bridge ]; then
  echo "Compilation du pont UM-1…"
  swiftc -O main.swift -framework IOUSBHost -framework IOKit -framework CoreMIDI -o um1-bridge || { echo "Compilation impossible (outils Xcode absents ?)."; exec sleep 2147483647; }
fi
waiting=0
while true; do
  if ioreg -p IOUSB -w0 | grep -q "UM-1@"; then
    waiting=0
    ./um1-bridge
    sleep 1
  else
    [ $waiting -eq 0 ] && echo "UM-1 non branchée : en attente."
    waiting=1
    sleep 2
  fi
done
