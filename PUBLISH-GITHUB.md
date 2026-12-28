# Publikasi frontend di GitHub Pages, backend WMS melalui CMD

Paket ini menjalankan tampilan React di GitHub Pages, sedangkan akses WMS tetap melalui Node.js di komputer Imam. Cloudflare Tunnel menghubungkan pengunjung ke backend lokal memakai HTTPS.

WMS_COOKIE tetap berada di `.env` lokal. Pengunjung memakai DASHBOARD_ACCESS_KEY yang berbeda dari Cookie. Kode akses diisi lewat tombol Koneksi WMS dan bertahan di memori tab, sehingga perlu diisi kembali setelah refresh.

## 1. Siapkan folder proyek

Ekstrak paket ke folder baru. Buka folder `pick-pack-dashboard` yang berisi package.json.
Klik bilah alamat File Explorer, ketik `cmd`, tekan Enter. Gunakan Node.js 24, lalu:

```cmd
npm install
```

Jika sudah memiliki `.env` dari proyek sebelumnya, salin ke folder baru ini. Jangan menimpa file `.env` dengan `.env.example`.

## 2. Buat repository GitHub kosong

Masuk ke akun GitHub **mamsexploit**, buat repository bernama `pick-pack-dashboard` dengan branch `main`.
Untuk GitHub Pages pada akun gratis, gunakan repository public. Jangan menambahkan data perusahaan atau rahasia ke repository.

Saat membuat repository, biarkan opsi README, .gitignore, dan license tidak dicentang agar repository kosong. Gunakan Git for Windows atau GitHub Desktop untuk mengupload sumber proyek, bukan file ZIP-nya.

Di CMD folder proyek, perintah awal untuk repository BARU dan KOSONG adalah:

```cmd
git init
git add .
git status --short
git commit -m "Publish warehouse dashboard frontend"
git branch -M main
```

Periksa hasil git status: `.env`, Cookie, file Excel dan snapshot komplain tidak boleh tercantum.
Untuk akun mamsexploit dan repository pick-pack-dashboard, jalankan:

```cmd
git remote add origin https://github.com/mamsexploit/pick-pack-dashboard.git
git push -u origin main
```

Ikuti login GitHub yang muncul pada komputer sendiri. Jangan menempelkan token GitHub ke chat atau memasukkannya ke URL remote. Jika repository sudah berisi project, jangan menggunakan force push; sesuaikan melalui clone/branch yang tepat.

Folder `.github/workflows` harus ikut terunggah. Workflow sudah disediakan dan menggunakan build frontend relatif agar mendukung alamat dengan path repository.

## 3. Aktifkan Pages

Di repository GitHub:

1. Settings → Pages.
2. Pada Build and deployment, ubah Source menjadi GitHub Actions.
3. Buka tab Actions → Deploy dashboard to GitHub Pages → Run workflow jika belum berjalan atau build pertama gagal sebelum Pages diaktifkan.
4. Tunggu pengujian, build, dan deploy selesai.
5. Gunakan alamat Pages yang ditampilkan, biasanya `https://mamsexploit.github.io/pick-pack-dashboard/`.

Halaman bisa dibuka sebelum backend tersambung. Report WMS akan meminta koneksi.
Tidak perlu menambahkan WMS_COOKIE atau DASHBOARD_ACCESS_KEY ke GitHub Secrets. Workflow tidak membutuhkan keduanya dan hanya mengupload folder `dist`.

## 4. Konfigurasikan backend lokal

Pada CMD folder proyek:

```cmd
npm run setup:public
```

Tempel alamat GitHub Pages yang sebenarnya ketika diminta. Script akan:

- Mempertahankan nilai WMS_COOKIE yang sudah ada.
- Membuat DASHBOARD_ACCESS_KEY acak jika belum ada.
- Mengisi ALLOWED_ORIGINS dengan origin Pages, misalnya `https://imam.github.io`, tanpa `/REPO/`.
- Menyimpan salinan konfigurasi sebelumnya ke `.env.backup` jika sudah ada `.env`.
- Menampilkan kode akses pada terminal lokal. Simpan privat untuk dipakai di tombol Koneksi WMS.

Jika Cookie belum diisi:

```cmd
notepad .env
```

Isi WMS_COOKIE dengan nilai Cookie dari sesi WMS yang diizinkan. Gunakan nilai setelah `Cookie:`, tanpa menulis awalan `Cookie:`. Jangan mengganti DASHBOARD_ACCESS_KEY dengan Cookie WMS.

Contoh STRUKTUR konfigurasi saja:

```dotenv
WMS_COOKIE="ISI_COOKIE_LOKAL_ANDA"
PORT=3001
DASHBOARD_ACCESS_KEY="DIBUAT_OTOMATIS_OLEH_SETUP"
ALLOWED_ORIGINS="https://mamsexploit.github.io"
```

Contoh placeholder tidak bisa dipakai untuk menjalankan mode publik. Jalankan setup untuk kode akses yang sebenarnya.

## 5. Pasang cloudflared di Windows

Unduh executable Windows 64-bit dari halaman resmi:
https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/

Ubah nama executable yang diunduh menjadi `cloudflared.exe`, lalu letakkan di folder proyek yang sama dengan package.json. File ini dikecualikan dari Git. Alternatifnya, pasang cloudflared pada PATH.

Paket tidak menyertakan executable Cloudflare. Gunakan unduhan dari sumber resmi di atas.

## 6. Jalankan dua CMD

CMD pertama, di folder proyek:

```cmd
npm run backend:public
```

CMD kedua, di folder yang sama:

```cmd
node --env-file=.env scripts/start-tunnel.mjs
```

Atau jalankan `scripts/start-backend.cmd` dan `scripts/start-tunnel.cmd`.
Script tunnel memeriksa bahwa backend memakai kode akses dan mode publik sebelum membuka koneksi.

Salin URL HTTPS berakhiran `.trycloudflare.com` yang ditampilkan cloudflared.
Jangan menutup kedua CMD. Komputer harus menyala, tidak sleep, dan memiliki koneksi internet.

Tidak perlu menjalankan npm run dev untuk tampilan GitHub Pages. `npm run dev` tetap tersedia untuk pengembangan lokal.

## 7. Hubungkan dari dashboard

Buka halaman GitHub Pages → klik **Koneksi WMS**:

- URL backend: alamat HTTPS tunnel yang baru muncul.
- Kode akses dashboard: nilai DASHBOARD_ACCESS_KEY dari .env lokal.
- Klik **Hubungkan**.

Buka Report Harian Picking atau Pick Accuracy. Backend akan membaca WMS hanya setelah kode akses diterima.

URL backend disimpan di browser agar mudah diisi kembali. Kode akses tidak disimpan di localStorage atau sessionStorage.
Jika URL tunnel berubah, ganti melalui Koneksi WMS tanpa mengupload ulang frontend. Pada browser/perangkat baru, isi URL dan kode akses kembali.

Ketika frontend dan backend terpisah, ALLOWED_ORIGINS harus cocok dengan ORIGIN halaman GitHub Pages yang membuka API. Nama repository/path tidak dimasukkan pada origin.

## 8. Menjalankan lagi besok

1. Buka CMD folder proyek, jalankan npm run backend:public.
2. Buka CMD kedua, jalankan node --env-file=.env scripts/start-tunnel.mjs.
3. Buka GitHub Pages, masukkan URL tunnel dan kode akses.

npm install dan setup tidak perlu diulang jika dependensi, alamat Pages, dan kode akses tetap sama. Jika Cookie sudah kedaluwarsa, perbarui di .env dan jalankan ulang backend. Jika ingin mengganti kode akses, kosongkan DASHBOARD_ACCESS_KEY lalu jalankan setup:public lagi.

## 9. Tunnel sementara dan penggunaan rutin

Quick Tunnel tidak memerlukan domain atau akun Cloudflare, tetapi alamatnya berubah setiap proses baru dan tidak memiliki jaminan uptime. Ini cocok untuk menguji publikasi.

Untuk alamat tetap pada penggunaan rutin, konfigurasikan named Cloudflare Tunnel dengan domain yang kamu kelola di Cloudflare. Arahkan hostname backend ke service HTTP `http://127.0.0.1:3001` pada komputer ini. Kode frontend sudah mendukung alamat HTTPS tetap; ubah melalui Koneksi WMS.
Pengaturan named tunnel bergantung pada akun/domain, sehingga belum dibuat otomatis oleh paket ini.

## 10. Pemeriksaan dan batasan

```cmd
npm test
npm run build:pages
```

Mode Pages memakai path aset relatif dan perutean hash. Template CSV juga mengikuti path repository.
Paket publikasi tidak menyertakan `.env`, data Excel, snapshot komplain lama, node_modules, atau hasil build. Snapshot lama di paket sebelumnya tidak dibutuhkan oleh frontend yang sekarang.

Upload discrepancy masih dilakukan di browser oleh pengguna. Data file dan catatan lokal tidak menjadi database bersama. Pengunjung yang memegang kode akses dapat membaca laporan picking; berikan kode hanya kepada pihak yang diizinkan.

Saat komputer, backend, atau tunnel berhenti, tampilan GitHub Pages tetap tersedia, tetapi report WMS tidak dapat diperbarui. Cookie WMS dan pembatasan sesi perusahaan tetap berlaku. Sinkronisasi berhenti saat sumber menolak karena sesi/lisensi, tanpa mengganti identitas otomatis.

GitHub Pages frontend ini dapat dilihat publik. Pembatasan kode akses diterapkan pada API data WMS, bukan menyembunyikan HTML atau kode frontend.

## Kendala umum

| Kondisi | Tindakan |
| --- | --- |
| Git tidak dikenali | Pasang Git for Windows, lalu buka CMD baru. |
| Workflow tidak muncul | Pastikan `.github/workflows/deploy.yml` ikut diupload pada branch main. |
| Pages belum aktif | Settings → Pages → Source: GitHub Actions, lalu jalankan ulang workflow. |
| URL/backend tidak dapat dijangkau | Pastikan kedua CMD hidup, URL tunnel benar, dan internet tersambung. |
| Origin belum diizinkan | Isi ALLOWED_ORIGINS dengan origin Pages yang benar, lalu restart backend. |
| Kode akses ditolak | Gunakan DASHBOARD_ACCESS_KEY dari .env, bukan Cookie; tunggu satu menit jika terlalu banyak percobaan. |
| Mode publik menolak start | Jalankan setup:public dan isi konfigurasi yang diperlukan. |
| WMS HTTP 509 atau sesi/lisensi penuh | Pulihkan akses melalui admin, lalu restart backend setelah sumber kembali tersedia. |
| Cloudflare gagal membuka Quick Tunnel | Periksa internet dan konfigurasi cloudflared lokal. Quick Tunnel dapat berbenturan dengan file konfigurasi tunnel lain; ikuti dokumentasi Cloudflare sebelum mengubahnya. |

## Referensi resmi

- https://vite.dev/guide/static-deploy.html#github-pages
- https://vite.dev/guide/build.html#relative-base
- https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages
- https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
- https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/
