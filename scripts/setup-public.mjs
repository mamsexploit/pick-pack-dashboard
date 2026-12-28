import {randomBytes} from 'node:crypto';
import {readFile, writeFile, copyFile} from 'node:fs/promises';
import {createInterface} from 'node:readline/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const envPath = path.join(root, '.env');
let contents;
try {contents = await readFile(envPath, 'utf8');}
catch (error) {if (error.code !== 'ENOENT') throw error;contents = await readFile(path.join(root, '.env.example'), 'utf8');}
const terminal = createInterface({input: process.stdin, output: process.stdout});
try {
  console.log('Siapkan akses backend. Nilai Cookie tidak ditampilkan atau diubah.');
  const value = await terminal.question('Alamat halaman GitHub Pages (https://USERNAME.github.io/REPO/): ');
  const page = new URL(value.trim());
  if (page.protocol !== 'https:' || page.username || page.password || page.search || page.hash || /USERNAME|NAMA_USER|CONTOH/i.test(page.hostname)) {
    throw new Error('Isi alamat HTTPS GitHub Pages milikmu, tanpa password atau query.');
  }
  const previous = contents.match(/^\s*DASHBOARD_ACCESS_KEY\s*=\s*["']?([A-Za-z0-9_-]{32,256})["']?\s*$/m)?.[1];
  const accessKey = previous || randomBytes(32).toString('hex');
  const values = {DASHBOARD_ACCESS_KEY: accessKey, ALLOWED_ORIGINS: page.origin};
  for (const [name, value] of Object.entries(values)) {
    const expression = new RegExp(`^\\s*${name}\\s*=.*$`, 'gm');
    const line = `${name}="${value}"`;
    if (expression.test(contents)) contents = contents.replace(expression, () => line);
    else contents += `\n${line}\n`;
  }
  try {await copyFile(envPath, envPath + '.backup');} catch (error) {if (error.code !== 'ENOENT') throw error;}
  await writeFile(envPath, contents, {mode: 0o600});
  console.log(`Origin diizinkan: ${page.origin}`);
  console.log('Kode akses dashboard (simpan privat, jangan upload ke GitHub):');
  console.log(accessKey);
  console.log('Konfigurasi tersimpan di .env lokal. Isi WMS_COOKIE jika belum, lalu jalankan npm run backend:public.');
} catch (error) {console.error(error.message);process.exitCode = 1;}
finally {terminal.close();}
