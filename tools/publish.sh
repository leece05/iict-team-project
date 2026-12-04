#!/usr/bin/env bash
# 공개 저장소 soomin007/secret-tidy에 게임이 돌아가는 데 꼭 필요한 파일만 올린다. GitHub Pages는 그 저장소 main의 루트를 그대로 배포한다.
# 올리는 것은 secret-tidy-prototype/의 마지막 커밋에서 문서(.md)와 점 파일을 뺀 나머지다. 작업 저장소에는 원격을 두지 않고, 공개는 이 스크립트로만 한다.
# 사용: bash tools/publish.sh "커밋 제목" ["다음 문단" ...]   (메시지를 주지 않으면 "게임 파일 갱신")
set -euo pipefail

REPO_URL=https://github.com/soomin007/secret-tidy.git
SITE_URL=https://soomin007.github.io/secret-tidy/
SRC=secret-tidy-prototype
# 이 명령에만 gh 로그인 토큰을 자격 증명으로 쓴다. 시스템 자격 증명 설정은 건드리지 않는다.
AUTH=(-c credential.helper= -c 'credential.helper=!gh auth git-credential')

# 공개 커밋에는 Claude 공동 작성자 줄을 달지 않는다(2026-11-08 사용자 결정). 사용자 설정에서도 껐지만, 설정이 바뀌어도 공개 저장소에는 들어가지 않게 여기서 한 번 더 막는다.
if printf '%s\n' "$@" | grep -qi 'co-authored-by:.*claude'; then
  echo "커밋 메시지에 Claude 공동 작성자 줄이 있어서 올리지 않았다. 그 줄을 빼고 다시 실행한다."
  exit 1
fi

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
if [ -n "$(git status --porcelain -- "$SRC")" ]; then
  echo "주의: $SRC에 커밋하지 않은 변경이 있다. 올라가는 것은 마지막 커밋의 내용이다."
fi

files=$(git ls-files -- "$SRC" | sed "s#^$SRC/##" | grep -vE '(^|/)\.|\.md$')
echo "올릴 파일 $(echo "$files" | wc -l | tr -d ' ')개:"
echo "$files" | sed 's/^/  /'

tmp=$(mktemp -d)
trap 'cd /; rm -rf "$tmp"' EXIT
# git archive는 core.autocrlf를 따라 윈도에서 CRLF로 내보내므로, 커밋된 바이트 그대로 나오게 끈다.
git -c core.autocrlf=false archive --format=tar -o "$tmp/game.tar" "HEAD:$SRC" $files

git "${AUTH[@]}" clone -q -c core.autocrlf=false "$REPO_URL" "$tmp/site"
cd "$tmp/site"
git symbolic-ref HEAD refs/heads/main
git rm -rq --ignore-unmatch -- .
tar -xf "$tmp/game.tar"
git add -A
if git diff --cached --quiet; then
  echo "공개 저장소와 달라진 파일이 없어서 올리지 않았다."
  exit 0
fi

msgs=()
for m in "$@"; do msgs+=(-m "$m"); done
[ ${#msgs[@]} -eq 0 ] && msgs=(-m "게임 파일 갱신")
git commit -q "${msgs[@]}"
git "${AUTH[@]}" push -q origin HEAD:main
echo "올렸다: $(git rev-parse --short HEAD). 배포가 끝나면 $SITE_URL 에 반영된다."
