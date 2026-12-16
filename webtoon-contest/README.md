# 사내 웹툰 공모전 투표 서비스

출품작을 **미리보기로 둘러보고**, **눌러서 전체 감상**하고, **이름·사번으로 투표**하는 웹 서비스입니다.
Docker 컨테이너 하나로 동작하고, 접속 포트는 **38090** 입니다.

| 주소 | 누가 | 하는 일 |
|---|---|---|
| `http://서버IP:38090/` | 모든 직원 | 출품작 목록. 카드에 마우스를 올리면(휴대폰은 화면에 카드가 보이면) 첫 장면이 천천히 흘러가는 미리보기 |
| `http://서버IP:38090/entry/번호` | 모든 직원 | 웹툰 전체를 세로 스크롤로 감상하고 투표 |
| `http://서버IP:38090/admin` | **관리자만** | 작품 등록·수정·삭제·순서 변경, 투표 현황·명단·CSV, 투표 열기/닫기·마감 시각·결과 공개 |

**사내망(이미지 pull 불가) 전용으로 배포합니다.** 실행 이미지를 zip에 넣어 `docker load`로 불러오므로
서버에서는 인터넷, `docker pull`, 다른 이미지(nginx·busybox 포함)가 필요 없습니다.
실행 중에도 외부로 접속하지 않습니다 (글꼴은 PC에 설치된 시스템 글꼴, CDN 사용 안 함).

---

## 1. 실행하기 (사내 서버, 인터넷 불필요)

배포 파일: `webtoon-contest-<버전>-offline.zip` (실행 이미지 + 설정 + 소스). 자세한 순서는 zip 안의 **`실행방법.txt`**.
서버 조건: x86_64 Linux, Docker 20.10 이상 (Docker Compose 가 없으면 `실행방법.txt` 부록 A의 `docker run` 방법).

```bash
unzip webtoon-contest-1.0.0-offline.zip && cd webtoon-contest
sudo docker load -i image/webtoon-contest-image.tar     # 파일에서 이미지 불러오기 (pull 아님)
cp .env.example .env                                   # ADMIN_PASSWORD 를 정하세요
sudo docker compose up -d                              # --build 는 붙이지 않습니다
```

- 직원 접속: `http://서버IP:38090`
- 관리자: `http://서버IP:38090/admin`
- 로그 보기: `sudo docker compose logs -f`
- 중지: `sudo docker compose down` (작품·투표 데이터는 그대로 남습니다)
- 서버 방화벽에서 **38090 포트**를 열어 주세요.
- 포트를 바꾸려면 `docker-compose.yml` 의 `"38090:38090"` 에서 **왼쪽 숫자**만 바꾸면 됩니다.
- `docker-compose.yml` 은 `pull_policy: never` 라서 인터넷에서 이미지를 받으려고 시도하지 않습니다.

### 배포 zip 만들기 (인터넷이 되는 x86_64 Linux PC)

```bash
sh scripts/build-offline-package.sh
# → dist/webtoon-contest-<버전>-offline.zip
```

이미지를 빌드(`node:22-alpine` 기반, 패키지 설치 포함)하고 `docker save` 로 저장한 뒤 실행 파일·안내문과 함께 묶습니다.
새 버전을 낼 때는 `docker-compose.yml` 의 `image: webtoon-contest:<버전>` 을 올린 뒤 다시 실행하세요.

## 2. 관리자

- 비밀번호는 `.env` 의 `ADMIN_PASSWORD` 입니다.
  비워 두면 첫 실행 때 자동으로 만들어지고 로그에 찍힙니다:
  `docker compose logs | grep 비밀번호` 또는 `docker compose exec webtoon-contest cat /data/admin-password.txt`
- 비밀번호를 바꾸려면 `.env` 수정 후 `docker compose up -d`. 기존 관리자 로그인은 모두 풀립니다.
- 일반 직원은 **보기와 투표만** 할 수 있습니다. 작품 업로드·수정·삭제, 투표 삭제·초기화, 설정 변경, CSV 내려받기는
  관리자 로그인(12시간 유지) 후에만 가능하며, 화면이 아니라 **서버가 모든 요청마다 검사**합니다.
  로그인은 10분에 10번까지만 시도할 수 있습니다.

## 3. 작품 올리기

1. `/admin` → **작품 관리** → **새 작품 등록**
2. 작품 제목, 작가(이름 또는 팀), 소개 입력
3. **원고 이미지**를 여러 장 선택 (끌어다 놓기 가능)
   - **파일 이름 순서대로** 위에서 아래로 이어 붙습니다. `01.jpg, 02.jpg, …` 처럼 번호를 붙여 주세요.
     (`2.jpg` 가 `10.jpg` 보다 앞에 오는 자연 정렬)
   - JPG·PNG·WEBP·GIF, 한 장 50MB, 작품당 300장까지 (`MAX_FILE_MB`, `MAX_PAGES` 로 변경)
4. **표지**는 선택입니다. 없으면 원고의 첫 장면이 표지가 됩니다.

등록하면 메인 화면 카드용 미리보기 이미지가 자동으로 만들어집니다.
수정할 때 원고를 다시 고르면 **전체 교체**, 고르지 않으면 기존 원고가 유지됩니다. 순서는 ↑↓ 버튼으로 바꿉니다.

**샘플 작품으로 먼저 둘러보기** (작품이 하나도 없을 때만 들어가며, 관리자 화면에서 지우면 됩니다):

```bash
sudo docker compose exec webtoon-contest node scripts/seed-demo.js
```

## 4. 투표 규칙

- 직원은 마음에 드는 작품의 **투표하기** → 이름·사번 입력 → 한 작품에 한 표.
- **같은 IP에서는 한 번만** 투표할 수 있습니다. 추가로 **같은 사번도 한 번만** 받습니다(같은 사람이 다른 기기로 다시 투표하는 것 방지).
- 투표 후에는 바꿀 수 없습니다. 잘못된 투표는 관리자가 **투표 현황 → 명단**에서 삭제하면 그 IP·사번으로 다시 투표할 수 있습니다.
- 관리자 **설정**: 투표 받기 켜기/끄기, 마감 일시(그 시각에 자동 마감), 결과 공개(메인 화면에 득표수·순위 표시).
- 결과 보관: **투표 현황 → 득표 결과 CSV / 명단 CSV** (엑셀에서 한글이 깨지지 않게 저장됩니다).

### 알아 둘 점: IP 기준 중복 방지의 한계

- 여러 직원이 **공유기/NAT 하나 뒤에** 있으면(일부 Wi-Fi, VPN 등) 서버에는 모두 같은 IP로 보여 **한 명만 투표**할 수 있습니다.
  사내망에서 서버에 바로 접속하면 보통 PC마다 IP가 달라 문제가 없지만, **오픈 전에 PC 두 대 이상으로 꼭 리허설**해 보세요.
  문제가 되면 `.env` 에서 `IP_LIMIT=off` 로 바꾸고 `sudo docker compose up -d` 하면 사번 중복만 막습니다.
- 사번이 진짜 본인 것인지는 확인하지 않습니다. 필요하면 명단 CSV로 사후 확인하세요.

### IP가 모두 같게 찍힐 때

관리자 → **투표 현황** 맨 위에 "지금 이 화면에 접속한 IP"가 보입니다.
**다른 PC에서** 열었는데 `172.17.0.1`, `172.18.0.1`, `192.168.65.1` 같은 주소가 보이면 컨테이너가 직원 PC의 실제 IP를 못 보는 상태입니다.
(서버 컴퓨터 자신에서 열었을 때 이렇게 보이는 것은 정상입니다.)

1. **Docker Desktop(Windows/Mac)** 은 구조상 실제 IP가 가려집니다. **Linux 서버의 Docker Engine** 에서 운영하세요.
2. **Linux 인데도 같게 보이면** `docker-compose.yml` 을 호스트 네트워크로 바꿉니다:
   ```yaml
   services:
     webtoon-contest:
       network_mode: host   # 추가
       # ports: 부분은 지우세요
   ```
3. **nginx 같은 리버스 프록시 뒤**에 둘 때는 프록시가 실제 IP를 넘기게 하고 `.env` 에 `TRUST_PROXY=1` 을 넣습니다.
   ```nginx
   location / {
     proxy_pass http://127.0.0.1:38090;
     proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
     proxy_set_header X-Forwarded-Proto $scheme;
     client_max_body_size 500m;   # 원고 업로드용
   }
   ```
   프록시 없이 `TRUST_PROXY` 를 켜면 누구나 헤더로 IP를 속일 수 있으니 켜지 마세요.

## 5. 설정값 (`.env`)

| 변수 | 기본값 | 설명 |
|---|---|---|
| `ADMIN_PASSWORD` | 자동 생성 | 관리자 비밀번호 |
| `IP_LIMIT` | `on` | `off` 이면 IP 중복을 허용하고 사번 중복만 막음 |
| `TRUST_PROXY` | (없음) | 리버스 프록시 뒤일 때 `1` (프록시 단계 수) |
| `DISPLAY_TZ` | `Asia/Seoul` | CSV 시각의 시간대 |
| `MAX_FILE_MB` | `50` | 이미지 한 장 최대 크기(MB) |
| `MAX_PAGES` | `300` | 작품당 최대 이미지 수 |
| `COOKIE_SECURE` | (없음) | HTTPS 로만 운영할 때 `1` |

## 6. 데이터와 백업

모든 데이터는 도커 볼륨 `webtoon-contest-data` (컨테이너 안 `/data`)에 있습니다.

- `contest.db` — 작품·투표·설정 (SQLite)
- `uploads/` — 원고·표지·미리보기 이미지
- `admin-password.txt` — 자동 생성된 관리자 비밀번호 (지정했다면 없음)

백업 (추가 이미지 없이 프로그램 이미지의 `tar` 사용, 현재 폴더에 `webtoon-backup.tgz` 생성):

```bash
sudo docker compose stop
sudo docker run --rm --user root -v webtoon-contest-data:/data -v "$PWD":/backup \
  webtoon-contest:1.0.0 tar czf /backup/webtoon-backup.tgz -C /data .
sudo docker compose start
```

복원은 `실행방법.txt` 의 "백업 / 복원" 을 보세요.
공모전을 완전히 처음부터 다시 하려면 `sudo docker compose down -v` (**작품과 투표가 모두 지워집니다**).

## 7. Docker 없이 실행 (개발용)

Node.js 22.13 이상:

```bash
npm ci
ADMIN_PASSWORD='비밀번호' npm start      # http://localhost:38090
```

데이터는 `./data` 폴더에 저장됩니다.

## 구조

```
webtoon-contest/
├── Dockerfile               이미지 빌드 (빌드할 때만 인터넷 필요)
├── docker-compose.yml       불러온 이미지로 실행 (pull 안 함)
├── .env.example, 실행방법.txt
├── src/
│   ├── server.js    페이지·API (Express). 관리자 API는 전부 로그인 검사
│   ├── db.js        SQLite(node:sqlite) 스키마
│   ├── auth.js      관리자 로그인(서명 쿠키), 시도 횟수 제한
│   └── images.js    이미지 저장, 카드용 미리보기 생성(sharp)
├── public/          화면 — index(목록) · entry(감상) · admin(관리자)
└── scripts/
    ├── build-offline-package.sh   사내망 배포용 zip 만들기
    └── seed-demo.js               샘플 작품 등록
```

디자인은 첨부된 디자인 가이드(Apple 스타일)를 따릅니다: 흰색·파치먼트(#f5f5f7)·다크 타일을 번갈아 쓰는 전면 섹션,
클릭 가능한 요소에만 쓰는 단일 파란색(#0066cc), 알약 모양 버튼, 18px 카드, 시스템 글꼴(SF Pro → Apple SD Gothic Neo / 맑은 고딕).
