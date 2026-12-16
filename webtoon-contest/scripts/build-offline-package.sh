#!/bin/sh
# 사내망(이미지 pull 불가) 설치용 zip 만들기 — 인터넷이 되는 x86_64 Linux PC에서 실행합니다.
#   sh scripts/build-offline-package.sh
# 결과: dist/webtoon-contest-<버전>-offline.zip
#   (실행 이미지 + docker-compose.yml + .env.example + 실행방법.txt + 소스)
set -eu
cd "$(dirname "$0")/.."

IMAGE=$(sed -n 's/^ *image: *//p' docker-compose.yml | head -n 1)
VERSION=${IMAGE##*:}
PLATFORM=${PLATFORM:-linux/amd64}
OUT=dist/webtoon-contest
ZIP=dist/webtoon-contest-$VERSION-offline.zip

echo "[1/3] 이미지 빌드: $IMAGE ($PLATFORM)"
# shellcheck disable=SC2086
docker build --platform "$PLATFORM" ${BUILD_OPTS:-} -f "${DOCKERFILE:-Dockerfile}" -t "$IMAGE" .

echo "[2/3] 이미지 저장"
rm -rf dist
mkdir -p "$OUT/image" "$OUT/source"
docker save "$IMAGE" -o "$OUT/image/webtoon-contest-image.tar"
cp docker-compose.yml .env.example 실행방법.txt README.md "$OUT/"
# source/ 에는 이 폴더 전체(재빌드용)를 넣습니다.
cp -R Dockerfile .dockerignore .gitignore docker-compose.yml .env.example 실행방법.txt README.md \
  package.json package-lock.json src public scripts "$OUT/source/"

echo "[3/3] zip 묶기"
# python 의 zipfile 은 한글 파일 이름에 UTF-8 표시를 남겨 Windows 탐색기에서도 깨지지 않습니다.
if command -v python3 > /dev/null 2>&1; then
  (cd dist && python3 - "$(basename "$ZIP")" webtoon-contest << 'PY'
import os, sys, zipfile
out, root = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for d, dirs, files in os.walk(root):
        dirs.sort()
        z.write(d)
        for f in sorted(files):
            z.write(os.path.join(d, f))
PY
  )
else
  (cd dist && zip -qr "$(basename "$ZIP")" webtoon-contest)
  echo "주의: python3 가 없어 zip 명령으로 묶었습니다. Windows 탐색기에서 한글 파일 이름이 깨져 보일 수 있습니다."
fi
ls -lh "$ZIP"
