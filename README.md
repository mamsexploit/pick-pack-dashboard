# Warehouse Dashboard — GitHub Pages + WMS lokal

Paket ini siap dibangun sebagai frontend GitHub Pages, dengan backend WMS yang berjalan di komputer Imam melalui CMD.

Panduan lengkap ada di **PUBLISH-GITHUB.md**.
Akun tujuan: mamsexploit. Repository yang disiapkan: pick-pack-dashboard.
Alamat Pages yang diharapkan setelah berhasil diterbitkan: https://mamsexploit.github.io/pick-pack-dashboard/

## Fitur

- Pick & Pack: impor durasi operasional Excel/CSV, filter, visualisasi, dan detail harian.
- Pick Accuracy: total SKU WMS per bulan, upload discrepancy, pencocokan akun, dan persentase akurasi.
- Report Harian Picking: akun aktif, Fcode, SKU, quantity, diagram peringkat, catatan manual per tanggal, dan pesan WhatsApp yang bisa disalin.
- Koneksi WMS: URL HTTPS backend dapat diubah dari UI; kode akses tetap di memori tab.

## Perintah

```cmd
npm install
npm test
npm run build:pages
```

Di repository GitHub: Settings → Pages → Source: GitHub Actions.
Workflow `.github/workflows/deploy.yml` melakukan test, build frontend, dan deploy folder dist.

## Backend untuk GitHub Pages

```cmd
npm run setup:public
```

Isi URL Pages saat diminta. Periksa `.env` dan isi WMS_COOKIE lokal jika belum ada.

CMD pertama:

```cmd
npm run backend:public
```

CMD kedua, setelah cloudflared dipasang sesuai panduan:

```cmd
node --env-file=.env scripts/start-tunnel.mjs
```

Buka Pages → Koneksi WMS → masukkan URL HTTPS tunnel dan DASHBOARD_ACCESS_KEY dari .env.

WMS_COOKIE dan kode akses tidak dikirim ke GitHub. Repository/paket publikasi tidak memuat snapshot komplain, file Excel sumber, atau konfigurasi privat.
API hanya membaca data setelah kode akses diperiksa. Nama akun, SKU, dan quantity tidak ditanam sebagai data awal frontend.

## Pengembangan lokal

Jalankan `npm run backend` pada CMD pertama dan `npm run dev` pada CMD kedua. Bila konfigurasi lokal sudah memakai kode akses, hubungkan melalui tombol Koneksi WMS dengan kode akses dan URL kosong.
Untuk build lokal satu server, `npm run build` lalu `npm run backend` dan buka http://localhost:3001/.

## Ketentuan operasional

- Fcode memakai field PO/container dari WMS; konfirmasikan definisinya dalam operasional.
- Total picker adalah jumlah akun aktif, bukan verifikasi individu fisik.
- Pick accuracy = 100% − (jumlah discrepancy / total SKU × 100%). Periode komplain belum dipadankan per transaksi picking.
- Catatan dan pemetaan akun tersimpan lokal di browser; file upload tidak menjadi database bersama.
- Komputer, koneksi internet, backend, dan tunnel harus tetap berjalan untuk sinkronisasi WMS.
- Quick Tunnel bersifat sementara. Untuk alamat tetap, gunakan named tunnel dengan akun/domain Cloudflare.
- Pembatasan sesi WMS tetap berlaku; penolakan sesi/lisensi menghentikan sinkronisasi sampai dipulihkan admin.

Lihat PUBLISH-GITHUB.md untuk instalasi, perintah Git, Pages, Cookie, tunnel, dan penanganan kendala.
