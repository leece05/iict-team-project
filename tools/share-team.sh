#!/usr/bin/env bash
# 팀 저장소 leece05/iict-team-project(비공개)에 게임 폴더와 검사 도구를 올린다. 개발은 이 작업 저장소에서 하고, 팀 저장소에는 이 스크립트로만 올린다.
# 올리는 것은 마지막 커밋의 secret-tidy-prototype/, tools/, .gitattributes다. 팀 저장소에서는 이 셋만 바꾸고, 팀원이 더한 다른 파일은 그대로 둔다.
# 팀 저장소에서 이 셋을 마지막으로 고친 사람이 내가 아니면 덮어쓰지 않고 멈춘다. 그 변경을 작업 저장소에 옮긴 뒤 SHARE_FORCE=1을 앞에 붙여 다시 실행한다.
# 사용: bash tools/share-team.sh "커밋 제목" ["다음 문단" ...]   (메시지를 주지 않으면 "게임 파일 갱신")
set -euo pipefail

REPO_URL=https://github.com/leece05/iict-team-project.git
PATHS=(secret-tidy-prototype tools .gitattributes)
# publish.sh처럼 이 명령에만 gh 로그인 토큰을 자격 증명으로 쓴다. 시스템 자격 증명 설정은 건드리지 않는다.
AUTH=(-c credential.helper= -c 'credential.helper=!gh auth git-credential')

# 팀 저장소 커밋에도 Claude 공동 작성자 줄을 달지 않는다(publish.sh와 같은 규칙).
if printf '%s\n' "$@" | grep -qi 'co-authored-by:.*claude'; then
  echo "커밋 메시지에 Claude 공동 작성자 줄이 있어서 올리지 않았다. 그 줄을 빼고 다시 실행한다."
  exit 1
fi

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
if [ -n "$(git status --porcelain -- "${PATHS[@]}")" ]; then
  echo "주의: 올릴 파일에 커밋하지 않은 변경이 있다. 올라가는 것은 마지막 커밋의 내용이다."
fi
me=$(git config user.email)
src=$(git rev-parse --short HEAD)

tmp=$(mktemp -d)
trap 'cd /; rm -rf "$tmp"' EXIT
# git archive는 core.autocrlf를 따라 윈도에서 CRLF로 내보내므로, 커밋된 바이트 그대로 나오게 끈다.
git -c core.autocrlf=false archive --format=tar -o "$tmp/share.tar" HEAD "${PATHS[@]}"

git "${AUTH[@]}" clone -q --no-checkout -c core.autocrlf=false "$REPO_URL" "$tmp/team"
cd "$tmp/team"
# 팀 저장소의 기본 브랜치가 무엇이든 main을 받아서 main에 올린다.
if git rev-parse -q --verify refs/remotes/origin/main >/dev/null; then
  git checkout -q -B main origin/main
  # 이 셋을 고친 커밋을 최근 것부터 훑어, 내 커밋이 나오기 전의 남의 커밋을 모은다.
  # awk가 중간에 끝나면 git log가 SIGPIPE로 실패해 스크립트가 멈추므로 끝까지 읽는다.
  others=$(git log --format='%h %ae %s' -- "${PATHS[@]}" | awk -v me="$me" '$2 == me { mine = 1 } !mine { print }')
  if [ -n "$others" ] && [ "${SHARE_FORCE:-}" != 1 ]; then
    echo "팀 저장소에서 다른 사람이 고친 커밋이 있어서 올리지 않았다:"
    echo "$others" | sed 's/^/  /'
    echo "그 변경을 작업 저장소에 옮긴 뒤 SHARE_FORCE=1을 앞에 붙여 다시 실행한다."
    exit 1
  fi
else
  # main이 아직 없으면(빈 저장소에 처음 올릴 때) 새로 만든다.
  git symbolic-ref HEAD refs/heads/main
fi

git rm -rq --ignore-unmatch -- "${PATHS[@]}"
tar -xf "$tmp/share.tar"
git add -A -- "${PATHS[@]}"
if git diff --cached --quiet; then
  echo "팀 저장소와 달라진 파일이 없어서 올리지 않았다."
  exit 0
fi
git diff --cached --shortstat

msgs=()
for m in "$@"; do msgs+=(-m "$m"); done
[ ${#msgs[@]} -eq 0 ] && msgs=(-m "게임 파일 갱신")
git commit -q "${msgs[@]}"
git "${AUTH[@]}" push -q origin HEAD:main
echo "올렸다: 팀 저장소 $(git rev-parse --short HEAD), 작업 저장소 $src 기준. https://github.com/leece05/iict-team-project"
