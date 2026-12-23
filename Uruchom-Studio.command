#!/bin/zsh
set -eu
cd -- "${0:A:h}"
umask 077
print 'Afterhours · prywatne studio. Dwie tury, maksymalnie pięć modeli, zero publicznych wpisów.'
print 'Używaj z serwerem lokalnym bez przekazywania zapytań do chmury. Ctrl+C przerywa kolejne tury.'
python3 -B -c 'import sys; sys.exit(0 if sys.version_info >= (3,10) else "Wymagany Python 3.10 lub nowszy.")'
python3 -B clients/start_studio.py --allow-local
