'use strict';
// 서버에서 비밀번호를 새로 정한다. 관리자가 자기 비밀번호를 잊었을 때 쓴다(다른 발표자는 관리 화면에서 링크를 만들어 준다).
//   node server/reset-password.js <아이디>        서버가 켜져 있어도 된다
//   sudo -u livepoll env DATA_DIR=/var/lib/livepoll node server/reset-password.js admin
const fs = require('node:fs');
const path = require('node:path');

function stop(text) {
  console.error(text);
  process.exit(1);
}
const login = process.argv[2];
const file = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'livepoll.db');
if (!login) stop('쓰는 법: node server/reset-password.js <아이디>');
if (!fs.existsSync(file)) stop(`저장 파일이 없어요: ${file}\nDATA_DIR 을 서버를 켤 때와 똑같이 적어 주세요.`);
// 다른 사용자(root 등)로 열면 그 사용자의 것인 파일이 옆에 생겨, 서버가 더는 저장하지 못하게 될 수 있다
if (process.getuid && fs.statSync(file).uid !== process.getuid()) stop('저장 파일의 주인과 같은 사용자로 실행해 주세요.\n예: sudo -u livepoll env DATA_DIR=/var/lib/livepoll node server/reset-password.js ' + login);

const db = require('./db').open(file);
const password = require('./auth')(db).resetOnServer(login);
const admins = db.all("SELECT login FROM users WHERE role='admin' ORDER BY created_at").map((u) => u.login);
db.close();
if (!password) stop(`'${login}' 아이디가 없어요. 관리자 아이디: ${admins.join(', ')}`);
console.log(`새 비밀번호: ${password}\n이 비밀번호로 로그인한 뒤, 오른쪽 위의 이름을 눌러 바꿔 주세요.`);
