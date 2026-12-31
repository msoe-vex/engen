#!/bin/sh
set -eu

npm run build:shared
./node_modules/.bin/tsc --noEmit --project ./services/core/tsconfig.json
./node_modules/.bin/tsc --noEmit --project ./services/collab/tsconfig.json
npm --prefix services/collab test
./node_modules/.bin/tsc --noEmit --project ./services/compile/tsconfig.json
npm --prefix services/compile test
./node_modules/.bin/tsc --noEmit --project ./services/backup/tsconfig.json
npm --prefix services/backup test
npm --prefix services/core test -- --run
python=python3
if [ -x "$PWD/.venv/bin/python3" ]; then
  python="$PWD/.venv/bin/python3"
fi
(cd services/judge && "$python" -m unittest discover -s tests)
./website/node_modules/.bin/tsc --noEmit --project ./website/tsconfig.json
npm --prefix website run lint
npm --prefix website test -- --run
npm run knip
