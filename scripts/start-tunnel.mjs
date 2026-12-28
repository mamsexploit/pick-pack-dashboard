import {spawn} from 'node:child_process';
import {access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {accessOptions} from '../server-access.mjs';
try {
  const options = accessOptions(process.env, true);
  const port = Number(process.env.PORT || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT tidak valid.');
  const origin = `http://127.0.0.1:${port}`;
  const response = await fetch(origin + '/api/health', {
    headers: {'X-Dashboard-Key': options.key}, signal: AbortSignal.timeout(5000), redirect: 'error',
  });
  const result = await response.json();
  if (!response.ok || !result.authenticationRequired || !result.publicMode) {
    throw new Error('Backend belum memakai konfigurasi publik yang sesuai. Jalankan npm run backend:public pada CMD pertama.');
  }
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const executable = path.join(root, 'cloudflared.exe');
  let binary = 'cloudflared';
  if (process.platform === 'win32') {
    try {await access(executable);binary = executable;} catch { /* Gunakan cloudflared pada PATH jika tersedia. */ }
  }
  console.log('Backend publik terverifikasi. Menjalankan tunnel sementara.');
  console.log('Salin URL HTTPS yang tampil ke Koneksi WMS pada dashboard GitHub Pages.');
  console.log('URL berubah setiap tunnel baru dimulai; biarkan kedua CMD terbuka.');
  const tunnel = spawn(binary, ['tunnel', '--url', origin], {stdio: 'inherit'});
  tunnel.on('error', () => {console.error('cloudflared tidak dapat dijalankan. Lihat PUBLISH-GITHUB.md untuk pemasangan.');process.exitCode = 1;});
  tunnel.on('exit', code => {process.exitCode = code || 0;});
} catch (error) {
  console.error(error.name === 'TypeError' || error.name === 'TimeoutError' ? 'Backend belum terhubung. Jalankan npm run backend:public pada CMD pertama.' : error.message);
  process.exitCode = 1;
}
