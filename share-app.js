import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendPasswordResetEmail, signOut,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  getFirestore, collection, addDoc, doc, setDoc, getDoc, getDocs,
  query, where, updateDoc, deleteDoc, increment, serverTimestamp, limit,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

const $ = (id) => document.getElementById(id);
const isKo = () => document.documentElement.classList.contains('lang-ko');
const bi = (ko, en) => (isKo() ? ko : en);
// Firestore 문서 제한(1MiB) 안에 들어가도록 여유를 둔 업로드 상한.
const MAX_FILE_BYTES = 800 * 1024;
const PAGE_SIZE = 20;
const FETCH_LIMIT = 500;

const LANGUAGES = [
  ['en', 'English / 영어'], ['ko', '한국어 / Korean'],
  ['ja', '日本語 / Japanese'], ['zh', '中文 / Chinese'],
  ['es', 'Español / Spanish'], ['fr', 'Français / French'],
  ['pt', 'Português / Portuguese'], ['id', 'Indonesia / 인도네시아어'],
  ['de', 'Deutsch / 독일어'], ['vi', 'Tiếng Việt / 베트남어'],
  ['hi', 'हिन्दी / 힌्दी'],
];
const langLabel = (code) => LANGUAGES.find(([c]) => c === code)?.[1] || code;

// firebase instances (set in init)
let auth, db, decksCol, deckFilesCol, reportsCol;
let user = null;
let parsed = null;          // { file, fileName, cardCount, folderCount, srcLang, tgtLang }
let browseCache = [];
let browseShown = 0;
let currentDetail = null;
let authMode = 'login';

function toast(ko, en, isError = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' error' : '');
  el.textContent = isKo() ? ko : en;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function authError(err) {
  switch (err.code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return ['이메일 또는 비밀번호가 올바르지 않습니다', 'Invalid email or password'];
    case 'auth/email-already-in-use':
      return ['이미 가입된 이메일입니다', 'This email is already registered'];
    case 'auth/weak-password':
      return ['비밀번호는 6자 이상이어야 합니다', 'Password must be at least 6 characters'];
    case 'auth/invalid-email':
      return ['이메일 형식이 올바르지 않습니다', 'Invalid email format'];
    case 'auth/popup-closed-by-user':
      return ['로그인 창이 닫혔습니다', 'The sign-in window was closed'];
    case 'auth/unauthorized-domain':
      return ['이 도메인이 Firebase Auth에 등록되지 않았습니다. 콘솔 설정을 확인하세요',
              'This domain is not authorized in Firebase Auth settings'];
    case 'auth/too-many-requests':
      return ['요청이 너무 많습니다. 잠시 후 다시 시도하세요', 'Too many requests. Try again later'];
    case 'auth/network-request-failed':
      return ['네트워크 오류가 발생했습니다', 'Network error'];
    default:
      return [err.message || '오류가 발생했습니다', 'Something went wrong'];
  }
}

// ---------- auth ----------
let pwVisible = false;
function renderPwToggle() {
  const input = $('password'), btn = $('pwToggle');
  if (!input || !btn) return;
  input.type = pwVisible ? 'text' : 'password';
  btn.querySelector('.eye-open').classList.toggle('hidden', pwVisible);
  btn.querySelector('.eye-off').classList.toggle('hidden', !pwVisible);
  btn.setAttribute('aria-label', pwVisible
    ? bi('비밀번호 숨기기', 'Hide password')
    : bi('비밀번호 표시', 'Show password'));
}

// ---------- init ----------
const cfg = window.CAMFICU_FIREBASE_CONFIG;
const configReady = cfg && cfg.apiKey && !cfg.apiKey.includes('PASTE')
  && cfg.appId && !cfg.appId.includes('PASTE');

if (!configReady) {
  $('authStatus').textContent = bi('Firebase 설정 필요', 'Firebase setup required');
  $('authActions').innerHTML =
    '<span class="muted">' + escapeHtml(bi('web app config 누락 — firebase-config.js를 확인하세요', 'web app config missing — see firebase-config.js')) + '</span>';
  $('browsePanel').insertAdjacentHTML('afterbegin',
    '<p class="note" style="color:var(--danger);">' + escapeHtml(bi('Firebase 웹 앱이 아직 설정되지 않았습니다. Firebase Console에서 웹 앱을 등록하고 firebase-config.js를 채우세요.', 'Firebase web app is not configured yet. Register a Web App in Firebase Console and fill firebase-config.js.')) + '</p>');
} else {
  const app = initializeApp(cfg);
  auth = getAuth(app);
  db = getFirestore(app);
  decksCol = collection(db, 'decks');
  deckFilesCol = collection(db, 'deckFiles');
  reportsCol = collection(db, 'reports');

  wireAuth();
  wireUpload();
  wireBrowse();
  wireModal();

  onAuthStateChanged(auth, (u) => {
    user = u;
    renderAuthBar();
    refreshUploadHint();
    loadMine();
  });
  loadBrowse();
}

// ---------- auth ----------
function wireAuth() {
  $('pwToggle').addEventListener('click', () => {
    pwVisible = !pwVisible;
    renderPwToggle();
  });
  renderPwToggle();

  $('googleBtn').addEventListener('click', async () => {
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (e) {
      const [ko, en] = authError(e);
      toast(ko, en, true);
    }
  });

  $('modeToggle').addEventListener('click', () => {
    authMode = authMode === 'login' ? 'signup' : 'login';
    const signup = authMode === 'signup';
    $('emailSubmit').textContent = signup ? bi('회원가입', 'Sign up') : bi('로그인', 'Sign in');
    $('password').autocomplete = signup ? 'new-password' : 'current-password';
    $('modeToggle').textContent = signup
      ? bi('계정이 있나요? 로그인', 'Have an account? Sign in')
      : bi('계정이 없나요? 회원가입', 'Need an account? Sign up');
  });

  $('emailForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('email').value.trim();
    const password = $('password').value;
    try {
      if (authMode === 'signup') {
        await createUserWithEmailAndPassword(auth, email, password);
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
      $('authPanel').classList.add('hidden');
      $('emailForm').reset();
    } catch (err) {
      const [ko, en] = authError(err);
      toast(ko, en, true);
    }
  });

  $('resetBtn').addEventListener('click', async () => {
    const email = $('email').value.trim();
    if (!email) {
      toast('이메일을 입력하세요', 'Enter your email first', true);
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      toast('비밀번호 재설정 이메일을 보냈습니다', 'Password reset email sent');
    } catch (err) {
      const [ko, en] = authError(err);
      toast(ko, en, true);
    }
  });
}

function renderAuthBar() {
  const actions = $('authActions');
  actions.innerHTML = '';
  if (user) {
    $('authStatus').textContent = '';
    const chip = document.createElement('span');
    chip.className = 'user-chip';
    chip.textContent = user.displayName || user.email || 'user';
    const out = document.createElement('button');
    out.className = 'btn ghost small';
    out.type = 'button';
    out.textContent = bi('로그아웃', 'Sign out');
    out.addEventListener('click', () => signOut(auth));
    actions.append(chip, out);
    $('authPanel').classList.add('hidden');
  } else {
    $('authStatus').textContent = bi('로그인하면 업로드할 수 있습니다', 'Not signed in — sign in to upload');
    $('authPanel').classList.remove('hidden');
  }
}

function refreshUploadHint() {
  $('uploadHint').textContent = user
    ? ''
    : bi('업로드하려면 로그인이 필요합니다', 'Sign in required to upload');
}

// ---------- file upload ----------
function wireUpload() {
  const drop = $('fileDrop');
  const input = $('fileInput');
  drop.addEventListener('click', () => input.click());
  ['dragover', 'dragenter'].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.add('dragover');
    }));
  ['dragleave', 'drop'].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.remove('dragover');
    }));
  drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files?.[0];
    if (f) handleFile(f);
  });
  input.addEventListener('change', () => {
    if (input.files?.[0]) handleFile(input.files[0]);
    input.value = '';
  });
  $('uploadForm').addEventListener('submit', (e) => {
    e.preventDefault();
    submitUpload();
  });
}

async function handleFile(file) {
  parsed = null;
  $('uploadForm').classList.add('hidden');
  $('previewBox').classList.remove('show');

  if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
    toast('JSON 파일만 업로드할 수 있습니다', 'Only .json files are allowed', true);
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    toast('파일이 너무 큽니다 (최대 800KB)', 'File too large (max 800KB)', true);
    return;
  }
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    toast('JSON 파일을 읽을 수 없습니다', 'Could not parse the JSON file', true);
    return;
  }
  if (!data || data.app !== 'camdic4u' || !Array.isArray(data.cards)) {
    toast('Camdic4U 앱에서 내보낸 파일이 아닙니다',
          'This is not a file exported from the Camdic4U app', true);
    return;
  }

  const folders = Array.isArray(data.folders) ? data.folders : [];
  const settings = data.settings || {};
  parsed = {
    file,
    fileName: file.name,
    cardCount: data.cards.length,
    folderCount: folders.length,
    srcLang: settings.sourceLanguage || '',
    tgtLang: settings.targetLanguage || '',
  };

  const kb = (file.size / 1024).toFixed(1);
  $('previewBox').innerHTML =
    `<strong>${escapeHtml(file.name)}</strong> · ${kb} KB<br>` +
    `<div class="chips">` +
    `<span class="chip">${parsed.cardCount} ${bi('단어', 'cards')}</span>` +
    `<span class="chip">${parsed.folderCount} ${bi('폴더', 'folders')}</span>` +
    (parsed.srcLang ? `<span class="chip">${escapeHtml(langLabel(parsed.srcLang))}</span>` : '') +
    (parsed.tgtLang ? `<span class="chip">${escapeHtml(langLabel(parsed.tgtLang))}</span>` : '') +
    `</div>`;
  $('previewBox').classList.add('show');

  if (!$('title').value) $('title').value = file.name.replace(/\.json$/i, '');
  if (parsed.srcLang) $('srcLang').value = parsed.srcLang;
  if (parsed.tgtLang) $('tgtLang').value = parsed.tgtLang;
  $('uploadForm').classList.remove('hidden');
  refreshUploadHint();
}

async function submitUpload() {
  if (!parsed) return;
  if (!user) {
    $('authPanel').classList.remove('hidden');
    toast('먼저 로그인하세요', 'Please sign in first', true);
    return;
  }
  const title = $('title').value.trim();
  if (!title) {
    toast('제목을 입력하세요', 'Please enter a title', true);
    return;
  }
  const btn = $('uploadBtn');
  btn.disabled = true;
  try {
    const deckId = crypto.randomUUID();
    const content = await parsed.file.text();
    // 메타데이터 문서를 먼저 만들고, 본문 문서를 이어서 생성한다.
    // 본문 생성 실패 시 메타데이터를 삭제해 깨진 덱이 남지 않게 한다.
    await setDoc(doc(decksCol, deckId), {
      title,
      description: $('description').value.trim(),
      authorUid: user.uid,
      authorName: user.displayName || user.email || 'Camdic4U user',
      cardCount: parsed.cardCount,
      folderCount: parsed.folderCount,
      sourceLanguage: $('srcLang').value,
      targetLanguage: $('tgtLang').value,
      fileName: parsed.fileName,
      sizeBytes: parsed.file.size,
      downloadCount: 0,
      reportCount: 0,
      status: 'published',
      createdAt: serverTimestamp(),
    });
    try {
      await setDoc(doc(deckFilesCol, deckId), {
        authorUid: user.uid,
        status: 'published',
        content,
        createdAt: serverTimestamp(),
      });
    } catch (e) {
      await deleteDoc(doc(decksCol, deckId)).catch(() => {});
      throw e;
    }
    toast('업로드되었습니다', 'Deck uploaded');
    $('uploadForm').reset();
    $('uploadForm').classList.add('hidden');
    $('previewBox').classList.remove('show');
    parsed = null;
    loadBrowse();
    loadMine();
  } catch (e) {
    toast('업로드에 실패했습니다', `Upload failed: ${e.message || e}`, true);
  } finally {
    btn.disabled = false;
  }
}

// ---------- browse ----------
function wireBrowse() {
  for (const [code, label] of LANGUAGES) {
    for (const id of ['srcLang', 'tgtLang', 'eSrcLang', 'eTgtLang']) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = label;
      $(id).appendChild(opt);
    }
  }
  $('sortSelect').addEventListener('change', sortBrowseAndRender);
  $('refreshBtn').addEventListener('click', () => {
    loadBrowse();
    loadMine();
  });
  $('loadMoreBtn').addEventListener('click', renderBrowsePage);
}

async function loadBrowse() {
  try {
    const snap = await getDocs(query(
      decksCol, where('status', '==', 'published'), limit(FETCH_LIMIT)));
    browseCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    browseShown = 0;
    sortBrowseAndRender();
  } catch (e) {
    browseCache = [];
    $('deckList').innerHTML = '';
    const msg = $('emptyMsg');
    msg.classList.remove('hidden');
    msg.textContent = bi(`단어장 로드 실패: ${e.message || e}`, `Failed to load decks: ${e.message || e}`);
  }
}

function sortBrowseAndRender() {
  const by = $('sortSelect').value;
  browseCache.sort((a, b) => {
    if (by === 'dl') return (b.downloadCount || 0) - (a.downloadCount || 0);
    return (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
  });
  renderBrowsePage();
}

function renderBrowsePage() {
  const list = $('deckList');
  if (browseShown === 0) list.innerHTML = '';
  const slice = browseCache.slice(browseShown, browseShown + PAGE_SIZE);
  browseShown += slice.length;
  for (const d of slice) list.appendChild(deckCard(d));
  $('deckCount').textContent = `${browseCache.length} ${bi('단어장', 'decks')}`;
  $('emptyMsg').classList.toggle('hidden', browseCache.length > 0);
  $('loadMoreBtn').classList.toggle('hidden', browseShown >= browseCache.length);
}

function deckCard(d) {
  const el = document.createElement('div');
  el.className = 'deck-card';
  const pair = d.sourceLanguage && d.targetLanguage
    ? `<span class="badge">${escapeHtml(d.sourceLanguage.toUpperCase())} → ${escapeHtml(d.targetLanguage.toUpperCase())}</span>` : '';
  el.innerHTML =
    `<h3>${escapeHtml(d.title)}</h3>` +
    (d.description ? `<p class="desc">${escapeHtml(d.description)}</p>` : '') +
    `<div class="deck-meta">${pair}` +
    `<span>${d.cardCount ?? 0} ${bi('단어', 'words')}</span>` +
    `<span>${escapeHtml(d.authorName || '')}</span>` +
    `<span>${formatDate(d.createdAt)}</span>` +
    `<span>&#11015; ${d.downloadCount ?? 0}</span></div>`;
  el.addEventListener('click', () => openDetail(d));
  return el;
}

function formatDate(ts) {
  const t = ts?.toDate ? ts.toDate() : (ts?._seconds ? new Date(ts._seconds * 1000) : null);
  return t ? t.toISOString().slice(0, 10) : '';
}

// ---------- my uploads ----------
async function loadMine() {
  const panel = $('minePanel');
  const list = $('mineList');
  if (!user) { panel.classList.add('hidden'); return; }
  try {
    const snap = await getDocs(query(
      decksCol,
      where('authorUid', '==', user.uid),
      where('status', '==', 'published'),
      limit(200)));
    const mine = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    panel.classList.toggle('hidden', mine.length === 0);
    list.innerHTML = '';
    for (const d of mine) {
      const card = deckCard(d);
      const del = document.createElement('button');
      del.className = 'btn danger small';
      del.type = 'button';
      del.textContent = bi('삭제', 'Delete');
      del.style.marginTop = '10px';
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm(bi('이 단어장을 삭제할까요?', 'Delete this deck?'))) return;
        await deleteDeck(d);
      });
      card.appendChild(del);
      list.appendChild(card);
    }
  } catch { /* ignore */ }
}

// ---------- detail modal ----------
function wireModal() {
  $('modalClose').addEventListener('click', () => $('detailModal').classList.add('hidden'));
  $('detailModal').addEventListener('click', (e) => {
    if (e.target === $('detailModal')) $('detailModal').classList.add('hidden');
  });
  $('mDownload').addEventListener('click', downloadCurrent);
  $('mReport').addEventListener('click', reportCurrent);
  $('mDelete').addEventListener('click', async () => {
    const d = currentDetail;
    if (!d || !user || d.authorUid !== user.uid) return;
    if (!confirm(bi('이 단어장을 삭제할까요?', 'Delete this deck?'))) return;
    await deleteDeck(d);
    $('detailModal').classList.add('hidden');
  });
  $('editClose').addEventListener('click', () => $('editModal').classList.add('hidden'));
  $('editCancel').addEventListener('click', () => $('editModal').classList.add('hidden'));
  $('editModal').addEventListener('click', (e) => {
    if (e.target === $('editModal')) $('editModal').classList.add('hidden');
  });
  $('mEdit').addEventListener('click', () => {
    const d = currentDetail;
    if (!d) return;
    $('eTitle').value = d.title || '';
    $('eDesc').value = d.description || '';
    $('eSrcLang').value = d.sourceLanguage || '';
    $('eTgtLang').value = d.targetLanguage || '';
    $('editModal').classList.remove('hidden');
  });
  $('editForm').addEventListener('submit', saveEdit);
  $('mReplace').addEventListener('click', () => $('replaceInput').click());
  $('replaceInput').addEventListener('change', handleReplaceFile);
}

async function saveEdit(e) {
  e.preventDefault();
  const d = currentDetail;
  if (!d || !user || d.authorUid !== user.uid) return;
  const meta = {
    title: $('eTitle').value.trim(),
    description: $('eDesc').value.trim(),
    sourceLanguage: $('eSrcLang').value,
    targetLanguage: $('eTgtLang').value,
  };
  if (!meta.title) {
    toast('제목을 입력하세요', 'Please enter a title', true);
    return;
  }
  try {
    await updateDoc(doc(decksCol, d.id), meta);
    Object.assign(d, meta);
    $('editModal').classList.add('hidden');
    openDetail(d);
    loadBrowse();
    loadMine();
    toast('수정되었습니다', 'Deck updated');
  } catch (err) {
    toast('수정에 실패했습니다', `Update failed: ${err.message || err}`, true);
  }
}

async function handleReplaceFile(e) {
  const file = e.target.files[0];
  e.target.value = '';
  const d = currentDetail;
  if (!file || !d || !user || d.authorUid !== user.uid) return;
  if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
    toast('JSON 파일만 업로드할 수 있습니다', 'Only .json files are allowed', true);
    return;
  }
  if (file.size > 800 * 1024) {
    toast('파일이 너무 큽니다 (최대 800KB)', 'File too large (max 800KB)', true);
    return;
  }
  let data, content;
  try {
    content = await file.text();
    data = JSON.parse(content);
  } catch {
    toast('JSON 파일을 읽을 수 없습니다', 'Could not parse the JSON file', true);
    return;
  }
  if (!data || data.app !== 'camdic4u' || !Array.isArray(data.cards)) {
    toast('Camdic4U 앱에서보낸 파일이 아닙니다', 'This is not a file exported from the Camdic4U app', true);
    return;
  }
  if (!confirm(bi('이 단어장의 내용을 새 파일로 교체할까요?', "Replace this deck's content with the new file?"))) return;
  const folders = Array.isArray(data.folders) ? data.folders : [];
  const settings = data.settings || {};
  const meta = {
    cardCount: data.cards.length,
    folderCount: folders.length,
    sizeBytes: file.size,
    fileName: file.name,
  };
  if (settings.sourceLanguage) meta.sourceLanguage = settings.sourceLanguage;
  if (settings.targetLanguage) meta.targetLanguage = settings.targetLanguage;
  try {
    await updateDoc(doc(deckFilesCol, d.id), { content });
    await updateDoc(doc(decksCol, d.id), meta);
    Object.assign(d, meta);
    openDetail(d);
    loadBrowse();
    loadMine();
    toast('파일이 교체되었습니다', 'File replaced');
  } catch (err) {
    toast('교체에 실패했습니다', `Replace failed: ${err.message || err}`, true);
  }
}

function openDetail(d) {
  currentDetail = d;
  $('mTitle').textContent = d.title || '';
  const pair = d.sourceLanguage && d.targetLanguage
    ? `${d.sourceLanguage.toUpperCase()} → ${d.targetLanguage.toUpperCase()}` : '';
  $('mMeta').innerHTML =
    `${pair ? `<span class="badge">${escapeHtml(pair)}</span>` : ''}` +
    `<span>${d.cardCount ?? 0} ${bi('단어', 'words')}</span>` +
    `<span>${d.folderCount ?? 0} ${bi('폴더', 'folders')}</span>` +
    `<span>by ${escapeHtml(d.authorName || '')}</span>` +
    `<span>${formatDate(d.createdAt)}</span>` +
    `<span id="mDlCount">&#11015; ${d.downloadCount ?? 0}</span>`;
  $('mDesc').textContent = d.description || '—';
  $('mChips').innerHTML =
    `<span class="chip">${escapeHtml(d.fileName || '')}</span>` +
    `<span class="chip">${((d.sizeBytes || 0) / 1024).toFixed(1)} KB</span>`;
  $('mNote').textContent = '';
  const isAuthor = !!(user && d.authorUid === user.uid);
  $('mDelete').classList.toggle('hidden', !isAuthor);
  $('mEdit').classList.toggle('hidden', !isAuthor);
  $('mReplace').classList.toggle('hidden', !isAuthor);
  $('detailModal').classList.remove('hidden');
  loadPreview(d);
}

const PREVIEW_COUNT = 3;
const THUMB_W = 72, THUMB_H = 54;

function argbCss(v) {
  const n = (v == null ? 0xFF000000 : v) >>> 0;
  const a = ((n >>> 24) & 0xFF) / 255;
  return `rgba(${(n >>> 16) & 0xFF},${(n >>> 8) & 0xFF},${n & 0xFF},${a})`;
}

function strokeSvg(strokes) {
  let out = '';
  for (const s of Array.isArray(strokes) ? strokes : []) {
    const pts = Array.isArray(s.points) ? s.points : [];
    if (!pts.length) continue;
    const color = argbCss(s.color);
    const sw = ((s.width || 0.012) * THUMB_W).toFixed(2);
    if (pts.length === 1) {
      const p = pts[0];
      out += `<circle cx="${(p[0] * THUMB_W).toFixed(2)}" cy="${(p[1] * THUMB_H).toFixed(2)}" r="${(parseFloat(sw) / 2).toFixed(2)}" fill="${color}"/>`;
      continue;
    }
    const points = pts
      .map((p) => `${(p[0] * THUMB_W).toFixed(2)},${(p[1] * THUMB_H).toFixed(2)}`)
      .join(' ');
    out += `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  return out;
}

function cardPreviewHtml(c) {
  const hw = ((c.isSentenceCard === true || !(c.surface || '').trim())
    ? c.lemma : c.surface).trim() || '—';
  const pron = c.pronunciation
    ? `<span class="pron">${escapeHtml(c.pronunciation)}</span>` : '';
  const meanings = [c.koreanMeaning, c.englishMeaning]
    .map((m) => (m || '').trim()).filter(Boolean);
  const mean = meanings.length
    ? `<div class="mean">${meanings.map(escapeHtml).join(' · ')}</div>` : '';
  const sent = (c.sentence || '').trim()
    ? `<div class="sent">${escapeHtml(c.sentence)}</div>` : '';
  const body = `<div class="hw">${escapeHtml(hw)}${pron}</div>${mean}${sent}`;
  const img = (c.imageUrl || '').trim();
  if (!/^https?:\/\//i.test(img)) {
    return `<div class="preview-card">${body}</div>`;
  }
  const attr = (c.imageAttribution || '').trim()
    ? `<div class="attr">${escapeHtml(c.imageAttribution)}</div>` : '';
  const u = escapeHtml(img);
  return `<div class="preview-card has-img">` +
    `<div class="thumb"><svg viewBox="0 0 ${THUMB_W} ${THUMB_H}" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">` +
    `<rect width="${THUMB_W}" height="${THUMB_H}" fill="#ECEAE6"/>` +
    `<image href="${u}" xlink:href="${u}" width="${THUMB_W}" height="${THUMB_H}" preserveAspectRatio="xMidYMid slice"/>` +
    strokeSvg(c.strokes) +
    `</svg></div>` +
    `<div class="body">${body}${attr}</div></div>`;
}

async function loadPreview(d) {
  const box = $('mPreview');
  box.innerHTML = `<p class="note">${bi('미리보기 불러오는 중…', 'Loading preview…')}</p>`;
  try {
    const snap = await getDoc(doc(deckFilesCol, d.id));
    if (currentDetail !== d) return;
    if (!snap.exists()) { box.innerHTML = ''; return; }
    const data = JSON.parse(snap.data().content);
    const all = Array.isArray(data.cards) ? data.cards : [];
    const cards = all.slice(0, PREVIEW_COUNT);
    if (!cards.length) { box.innerHTML = ''; return; }
    const rest = all.length - cards.length;
    box.innerHTML =
      `<div class="preview-title">${bi('미리보기', 'Preview')}</div>` +
      cards.map(cardPreviewHtml).join('') +
      (rest > 0 ? `<p class="note">+${rest} ${bi('개 더', 'more')}</p>` : '');
  } catch {
    if (currentDetail === d) box.innerHTML = '';
  }
}

async function downloadCurrent() {
  const d = currentDetail;
  if (!d) return;
  const btn = $('mDownload');
  btn.disabled = true;
  try {
    const snap = await getDoc(doc(deckFilesCol, d.id));
    if (!snap.exists()) throw new Error('deck file not found');
    const blob = new Blob([snap.data().content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = d.fileName || 'deck.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    updateDoc(doc(db, 'decks', d.id), { downloadCount: increment(1) })
      .catch(() => {});
    d.downloadCount = (d.downloadCount || 0) + 1;
    const el = $('mDlCount');
    if (el) el.innerHTML = `&#11015; ${d.downloadCount}`;
    toast('다운로드를 시작합니다', 'Download started');
  } catch (e) {
    toast('다운로드에 실패했습니다', `Download failed: ${e.message || e}`, true);
  } finally {
    btn.disabled = false;
  }
}

async function reportCurrent() {
  const d = currentDetail;
  if (!d) return;
  if (!user) {
    $('authPanel').classList.remove('hidden');
    toast('신고하려면 로그인이 필요합니다', 'Sign in required to report', true);
    return;
  }
  const reason = prompt(bi('신고 사유를 입력하세요 (선택):', 'Reason (optional):'), '');
  if (reason === null) return;
  try {
    await addDoc(reportsCol, {
      deckId: d.id,
      reporterUid: user.uid,
      reporterName: user.displayName || user.email || '',
      reason: reason.slice(0, 500),
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'decks', d.id), { reportCount: increment(1) });
    toast('신고가 접수되었습니다', 'Report submitted. Thank you.');
  } catch (e) {
    toast('신고에 실패했습니다', `Report failed: ${e.message || e}`, true);
  }
}

async function deleteDeck(d) {
  try {
    await deleteDoc(doc(db, 'decks', d.id));
    try { await deleteDoc(doc(deckFilesCol, d.id)); } catch { /* best-effort */ }
    toast('삭제되었습니다', 'Deck deleted');
    loadBrowse();
    loadMine();
  } catch (e) {
    toast('삭제에 실패했습니다', `Delete failed: ${e.message || e}`, true);
  }
}

// ---------- language ----------
function refreshLang() {
  const ko = isKo();
  const sortOpts = $('sortSelect').options;
  if (sortOpts.length >= 2) {
    sortOpts[0].textContent = ko ? '최신순' : 'Newest';
    sortOpts[1].textContent = ko ? '다운로드순' : 'Most downloaded';
  }
  const signup = authMode === 'signup';
  $('emailSubmit').textContent = signup ? bi('회원가입', 'Sign up') : bi('로그인', 'Sign in');
  $('modeToggle').textContent = signup
    ? bi('계정이 있나요? 로그인', 'Have an account? Sign in')
    : bi('계정이 없나요? 회원가입', 'Need an account? Sign up');
  $('description').placeholder = bi('어떤 단어장이인가요?', 'What does this deck cover?');
  renderPwToggle();
  renderAuthBar();
  refreshUploadHint();
  if (browseCache.length) {
    browseShown = 0;
    sortBrowseAndRender();
  }
  loadMine();
}
document.addEventListener('camdic4u:lang', refreshLang);
refreshLang();
