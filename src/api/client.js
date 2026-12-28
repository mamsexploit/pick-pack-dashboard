// Kode akses hanya berada di memori tab, tidak di bundle atau penyimpanan browser.
const remoteMode = import.meta.env.MODE === 'pages';
const storageKey = `warehouse-backend-url-v1:${import.meta.env.BASE_URL}`;
const listeners = new Set();
let key = '';
let epoch = 0;
let url = '';
try {url = localStorage.getItem(storageKey) || '';} catch { /* Pengaturan tetap dapat dipakai selama tab terbuka. */ }
let state = Object.freeze({url, ready: !remoteMode && !url, revision: 0, open: false});
const emit = patch => {
  state = Object.freeze({...state, ...patch});
  for (const listener of listeners) listener();
};
export const subscribeBackend = listener => {listeners.add(listener);return () => listeners.delete(listener);};
export const getBackendState = () => state;
export const openBackend = () => emit({open: true});
export const closeBackend = () => emit({open: false});

export function normalizeBackendUrl(value) {
  if (!value.trim()) {
    if (remoteMode) throw new Error('Isi URL HTTPS backend yang ditampilkan oleh tunnel.');
    return '';
  }
  let result;
  try {result = new URL(value.trim());} catch {throw new Error('Alamat backend belum berupa URL yang valid.');}
  const loopback = ['localhost', '127.0.0.1'].includes(result.hostname);
  if (result.username || result.password || result.search || result.hash || result.pathname !== '/' ||
      (result.protocol !== 'https:' && !(loopback && result.protocol === 'http:'))) {
    throw new Error('Gunakan origin HTTPS tanpa path, query, Cookie, atau password. HTTP hanya untuk localhost.');
  }
  return result.origin;
}

export async function connectBackend(value, accessKey, signal) {
  const target = normalizeBackendUrl(value);
  const candidate = accessKey.trim();
  if ((remoteMode || target) && candidate.length < 32) throw new Error('Isi kode akses backend dari .env (minimal 32 karakter), bukan WMS Cookie.');
  const id = ++epoch;
  const response = await fetch(`${target}/api/health`, {
    signal, mode: 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store',
    headers: candidate ? {'X-Dashboard-Key': candidate} : {},
  });
  if (!(response.headers.get('content-type') || '').includes('application/json')) throw new Error('Backend belum mengembalikan JSON. Periksa alamat tunnel dan backend CMD.');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Backend merespons HTTP ${response.status}.`);
  if (!result.ok || (target && (!result.authenticationRequired || !result.publicMode))) throw new Error('Backend publik harus memakai kode akses. Jalankan npm run backend:public.');
  if (id !== epoch || signal?.aborted) return;
  key = candidate;
  url = target;
  try {if (url) localStorage.setItem(storageKey, url);else localStorage.removeItem(storageKey);} catch { /* Hanya URL yang disimpan. */ }
  emit({url, ready: true, revision: state.revision + 1, open: false});
}

export function disconnectBackend() {
  epoch++;
  key = '';
  emit({ready: false, revision: state.revision + 1, open: true});
}

export async function apiFetch(path, options = {}) {
  if (!path.startsWith('/api/')) throw new Error('Path API tidak diizinkan.');
  if (!state.ready) {
    openBackend();
    throw new Error('Hubungkan backend melalui tombol Koneksi WMS terlebih dahulu.');
  }
  const revision = state.revision;
  const headers = new Headers(options.headers);
  if (key) headers.set('X-Dashboard-Key', key);
  let response;
  try {
    response = await fetch(`${url}${path}`, {...options, headers, mode: 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store'});
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Backend tidak dapat dijangkau. Periksa CMD backend, tunnel, koneksi internet, dan ALLOWED_ORIGINS.');
  }
  if (revision !== state.revision) throw new DOMException('Koneksi backend berubah.', 'AbortError');
  if (response.status === 401) {
    disconnectBackend();
    throw new Error('Kode akses tidak sesuai atau backend berubah. Hubungkan kembali.');
  }
  return response;
}
