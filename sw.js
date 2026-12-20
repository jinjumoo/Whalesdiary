// 고래의 하루 · 오프라인용 서비스워커
const CACHE = 'whale-diary-v3';
const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png'];
// 앱이 돌아가는 데 꼭 필요한 바깥 파일: 처음 설치할 때 미리 받아 둔다 (두 번째 실행을 기다리지 않도록)
const EXTERNAL = [
  'https://www.gstatic.com/firebasejs/10.7.1/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore-compat.js',
  'https://fonts.googleapis.com/css2?family=Gowun+Batang:wght@400;700&family=Playfair+Display:wght@500;600;700&family=EB+Garamond:wght@400;500;600&family=Song+Myung&family=Noto+Sans+KR:wght@400;500&display=swap'
];
const PAGE_WAIT = 3000;   // 화면(index.html): 이 시간 안에 서버 응답이 없으면 저장본으로 연다
const AUTH_WAIT = 4000;   // 로그인 확인 요청: 응답 없으면 '연결 안 됨'으로 끝내서 저장된 로그인으로 바로 들어가게

function withTimeout(p, ms){
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => Promise.all([
    ...SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})),
    ...EXTERNAL.map(u => fetch(u, { mode: 'cors', credentials: 'omit' })
      .then(res => { if(res.ok) return c.put(u, res); }).catch(() => {}))
  ])));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);

  // 로그인 유지 확인(앱 켤 때마다 자동으로 나감): 기내 와이파이처럼 응답 없이 멈추는 연결에서
  // Firebase가 30초 넘게 기다리는 동안 로그인 화면에 갇히는 문제 → 몇 초 안에 응답 없으면 '네트워크 오류'로 끝낸다.
  // (Firebase는 네트워크 오류일 때 로그인을 그대로 유지한다. 실제 구글 로그인 요청은 건드리지 않음)
  if(req.method === 'POST' && (
      (url.host === 'identitytoolkit.googleapis.com' && /accounts:lookup/.test(url.pathname)) ||
      (url.host === 'securetoken.googleapis.com' && /\/token$/.test(url.pathname)))){
    e.respondWith(withTimeout(fetch(req), AUTH_WAIT).catch(() => Response.error()));
    return;
  }

  if(req.method !== 'GET') return;
  // 데이터·로그인 통신은 건드리지 않음 (Firebase SDK가 자체 처리)
  if(/firestore\.googleapis\.com|identitytoolkit|securetoken|accounts\.google\.com|firebaseapp\.com|apis\.google\.com|frankfurter/.test(url.host + url.pathname)) return;

  if(req.mode === 'navigate'){
    // 온라인이면 최신 index.html, 오프라인이거나 응답이 늦으면 저장해둔 것
    const cached = () => caches.match('./index.html').then(r => r || caches.match('./'));
    const net = fetch(req).then(res => {
      // 정상 응답만 저장 (기내 와이파이 로그인 페이지·오류 페이지가 앱 대신 저장되지 않도록)
      if(res && res.ok && res.type === 'basic' && !res.redirected){
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put('./index.html', copy));
      }
      return res;
    });
    e.respondWith((async () => {
      if(self.navigator && self.navigator.onLine === false){
        const hit = await cached();
        if(hit){ net.catch(() => {}); return hit; }
      }
      try{
        const res = await withTimeout(net, PAGE_WAIT);
        if(res.ok || res.type === 'opaqueredirect') return res;
        const hit = await cached();
        return hit || res;
      }catch(err){
        const hit = await cached();
        if(hit) return hit;
        return net;   // 저장본도 없으면 서버 응답을 끝까지 기다림
      }
    })());
    return;
  }
  // 그 외(스크립트·글꼴·이미지): 저장본을 먼저 보여주고 뒤에서 갱신
  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        if(res && (res.ok || res.type === 'opaque')){
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => hit || Response.error());
      if(hit){ e.waitUntil(net.catch(() => {})); return hit; }
      return net;
    })
  );
});
