# AI 사용 기록

수업 규정에 따라 이 프로토타입에서 AI를 쓴 곳과 참고한 외부 자료를 적는다. 작업할 때마다 행을 더한다.

| 날짜 | 도구 | 파일 또는 기능 | 내용 |
| --- | --- | --- | --- |
| 2026-11-08 | Claude (claude.ai) | 프로토타입 기획서 | 기획서 작성 |
| 2026-11-08 | Claude Code | lib/p5.min.js | npm의 p5 2.3.4 패키지(https://www.npmjs.com/package/p5)에서 받아 넣고 무결성 해시를 확인함 |
| 2026-11-08 | Claude Code | index.html, style.css | 스크립트 불러오는 순서, 여백 제거와 캔버스 가운데 정렬 작성 |
| 2026-11-08 | Claude Code | sketch.js | 캔버스 비율 유지 확대와 축소, 장면 전환, 마우스 좌표 변환, 입력 분배 작성. 입력 처리 방식은 같은 패키지의 p5 2.3.4 소스(lib/p5.js)를 읽고 맞춤 |
| 2026-11-08 | Claude Code | config.js | 설정값과 규칙 스위치 작성 |
| 2026-11-08 | Claude Code | data/zones.js | 방 전체 화면의 구역 네 곳 배치 작성 |
| 2026-11-08 | Claude Code | src/timer.js | 전역 타이머 작성 |
| 2026-11-08 | Claude Code | src/ui.js | 버튼, HUD, 안내 문구, DEBUG 표시 작성 |
| 2026-11-08 | Claude Code | src/scenes/ | 인트로, 방 전체, 근접 컷, 회상, 결과 장면의 뼈대와 "문 열어 주기" 확인 창 작성 |
| 2026-11-08 | Claude Code | data/zones.js, data/items.js | 장소별 드롭 대상과 물건 30개의 임시 데이터, 좌표 배치 작성 |
| 2026-11-08 | Claude Code | src/itemManager.js | 물건 상태, 클릭 판정, 집어서 끌기, 놓기 판정 작성 |
| 2026-11-08 | Claude Code | src/ui.js, src/scenes/zone.js | 물건과 드롭 대상 그리기, 메모 카드, 잘못 놓았을 때 안내 문구 작성 |
| 2026-11-08 | Claude Code | src/gestures.js, src/itemManager.js | 이불 개기(쓸기 판정, 높이 줄이기)와 얼룩 닦기(영역 안 이동 거리 누적, 불투명도 낮추기) 작성 |
| 2026-11-08 | Claude Code | src/scenes/flashback.js, src/itemManager.js | 사진을 처음 누를 때 근접 컷 위에 겹치는 회상, 사진마다 한 번 재생하는 규칙 작성 |
| 2026-11-08 | Claude Code | src/scoring.js, data/endings.js | 숨김 점수, 청소 점수, 시간 보너스, 엔딩 세 가지 판정과 [임시] 엔딩 문구 작성 |
| 2026-11-08 | Claude Code | src/scenes/result.js | 결과 화면(점수 내역, 남은 시간, 숨기지 못한 물건과 잘못 숨긴 물건 목록, 다시 하기) 작성 |
| 2026-11-08 | Claude Code | sketch.js, src/ui.js | 디버그 키(D, P, [, ], E, R)와 디버그 표시(판정 영역, 실시간 점수) 작성 |
| 2026-11-08 | Claude Code | README.md, AI_USAGE.md | 실행 방법, 조작법, 디버그 키, 가정 목록, 수동 확인 필요 목록 작성 |
| 2026-11-08 | Claude Code | GitHub Pages 배포, README.md | 이 폴더의 게임 파일만 공개 저장소에 올리는 도구(작업 저장소의 tools/publish.sh)를 작성하고 GitHub Pages에 배포함. 배포본에서 같은 검사를 돌려 통과한 결과와 배포 주소를 README에 반영함 |
| 2026-11-08 | Claude Code | config.js, data/endings.js, data/items.js, src/scenes/result.js | 주석 문구 다듬기 |
| 2026-11-09 | Claude Code | data/covers.js, src/itemManager.js, src/ui.js, src/scenes/zone.js, config.js | 숨은 물건 찾기 시험용 덮개와 물건 위 글자 표시 방식(ITEM_LABELS) 작성 |
| 2026-11-09 | Claude Code | src/playLog.js, src/timer.js, src/scenes/result.js, sketch.js | 플레이 기록(찾는 시간, 덮개, 재방문, 손대지 않은 물건)과 결과 화면의 기록 칸 작성 |
| 2026-11-09 | Claude Code | README.md | 덮개, 물건 위 글자, 플레이 기록의 조작법과 가정 반영 |
| 2026-11-16 | Claude Code | src/art.js, src/ui.js, src/scenes/, data/items.js, data/covers.js, data/zones.js | 그레이박스 그림 작성. 방 전체를 정면 단면으로, 근접 컷을 비스듬히 내려다본 가구 면으로 바꾸고 물건, 덮개, 드롭 대상을 p5 도형으로 그림. 그림 파일이나 생성형 이미지는 쓰지 않음. 참고: Unpacking 제작 인터뷰(방마다 물건이 놓일 면을 먼저 그레이박스로 그린 방식), The Level Design Book의 블록아웃 장 |
| 2026-11-16 | Claude Code | src/ui.js, src/scenes/ | 화면 문구에서 [임시] 머리말을 떼고 '임시 문구' 표시를 메모 카드와 결과 화면에만 둠. 놓기 거절 안내와 확인 창 문구를 짧게 고침 |
| 2026-11-21 | Claude (claude.ai) | HANDOFF-v2.md, data/content.js | 기획 초안을 프로토타입용 데이터와 지시문으로 정리 |
| 2026-11-22 | Claude Code | lib/p5.min.js | npm의 p5 2.4.0 패키지(https://www.npmjs.com/package/p5)에서 받아 바꿔 넣고 무결성 해시를 확인함 |
| 2026-11-22 | Claude Code | index.html, config.js, sketch.js, src/timer.js, src/state.js, src/objects.js, src/ui.js, src/scenes/, src/overlays/confirm.js, data/layout.js | v2 뼈대 작성. v1의 화면 확대와 축소, 타이머, 입력 분배를 살리고 시작, 오프닝, 안내, 방 전체, 근접 컷, 엔딩, 결과 장면과 [준비 완료] 확인 창, 클릭과 드래그 구분, 디버그 키 N, P, [, ], R을 새로 씀 |
| 2026-11-22 | Claude Code | data/cleaning.js, data/layout.js | 청소 물건 13개와 놓는 곳 10곳의 임시 정의, 방 전체와 근접 컷 네 곳의 id별 좌표 작성 |
| 2026-11-22 | Claude Code | src/objects.js, src/state.js, src/gestures.js, src/ui.js, src/scenes/zone.js | 근접 컷 그리기(판정 물건, 사진 액자, 청소 물건, 점선 놓는 곳), 클릭과 드래그 구분(8px), 메모 카드와 [자세히 보기] 작성 |
| 2026-11-22 | Claude Code | src/objects.js, src/gestures.js, src/scenes/zone.js, src/overlays/hiddenList.js | 놓는 곳 판정(숨김 장소, 휴지통, 빨래 바구니), 이불 쓸기와 얼룩 닦기, 숨긴 개수 표시, 숨긴 물건 꺼내기 목록(ALLOW_UNHIDE) 작성 |
| 2026-11-22 | Claude Code | src/overlays/flashback.js, src/overlays/photoView.js, src/overlays/call.js, src/scenes/room.js, src/scenes/zone.js, src/state.js | 사진 회상과 다시 보기, 고양이 배치와 근접 컷에서 내 물건 옆을 옮겨 다니기, 전화 창(지문, 대사, 선택지, 대답, 회상 뒤로 미루기) 작성 |
| 2026-11-22 | Claude Code | src/scoring.js, src/state.js, sketch.js, src/scenes/result.js | 점수와 엔딩 판정(기획서 5장과 9장), 결과 화면의 점수 내역과 테스트용 기록, console JSON 기록, 디버그 키 H, C, V, E와 디버그 표시 작성 |
| 2026-11-22 | Claude Code | README.md, AI_USAGE.md | v2 실행 방법, 조작법, 디버그 키, 설정값 표, 가정과 수동 확인 필요 목록 작성 |
| 2026-11-22 | Claude Code | GitHub Pages 배포, README.md | v2 게임 파일을 공개 저장소에 올리고(tools/publish.sh), 배포본 파일의 해시 대조와 브라우저 검사 결과를 README에 반영함 |
| 2026-11-22 | Claude Code | src/iso.js, data/layout.js, src/objects.js, src/scenes/room.js, src/scenes/zone.js, src/ui.js, src/overlays/ | 방 전체와 근접 컷 네 곳을 2:1 아이소메트릭 블록으로 다시 그림. 격자 좌표 배치, 블록 윤곽과 이름표로 하는 클릭 판정, 모서리 정리 |
| 2026-11-22 | Claude Code | src/scenes/guide.js | 게임 방법 안내를 쪽마다 아이소메트릭 정지 그림과 고른 원문 줄로 바꿈 |
| 2026-12-04 | Claude Code | tools/share-team.sh, README.md | 팀 저장소(leece05/iict-team-project)에 이 폴더와 검사 도구를 올리는 스크립트를 작성하고 처음 올림 |
