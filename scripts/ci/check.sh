#!/bin/sh
set -eu

npm run build:shared
./node_modules/.bin/tsc --noEmit --project ./services/core/tsconfig.json
./node_modules/.bin/tsc --noEmit --project ./services/collab/tsconfig.json
npm --prefix services/collab test
./node_modules/.bin/tsc --noEmit --project ./services/compile/tsconfig.json
./node_modules/.bin/tsc --noEmit --project ./services/backup/tsconfig.json
npm --prefix services/core test -- --run
./website/node_modules/.bin/tsc --noEmit --project ./website/tsconfig.json
npm --prefix website run lint
npm --prefix website test -- --run
npm run knip
