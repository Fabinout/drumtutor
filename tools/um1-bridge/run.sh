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
# Si le module MIDI Roland (/Library/Audio/MIDI Drivers) est installé, macOS
# ouvre lui-même l'interface (entrée « UM-1 ») : le pont ne peut alors pas
# l'ouvrir et n'est pas nécessaire. On le signale une fois, puis on attend.
waiting=0
native=0
while true; do
  if ioreg -p IOUSB -w0 | grep -q "UM-1@"; then
    waiting=0
    if ./um1-bridge 2>/tmp/um1-bridge-err.$$; then :; else
      if grep -q "introuvable\|exclusive\|not permitted" /tmp/um1-bridge-err.$$; then
        [ $native -eq 0 ] && echo "UM-1 déjà prise en charge par macOS (entrée « UM-1 ») : pont inutile."
        native=1
        sleep 5
        continue
      fi
      cat /tmp/um1-bridge-err.$$
    fi
    native=0
    sleep 1
  else
    native=0
    [ $waiting -eq 0 ] && echo "UM-1 non branchée : en attente."
    waiting=1
    sleep 2
  fi
done
