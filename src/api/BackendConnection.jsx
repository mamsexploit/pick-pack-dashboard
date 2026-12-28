import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {closeBackend, connectBackend, disconnectBackend, getBackendState, openBackend, subscribeBackend} from './client.js';
import './connection.css';

export function useBackend() {return useSyncExternalStore(subscribeBackend, getBackendState);}

export default function BackendConnection() {
  const backend = useBackend();
  const [url, setUrl] = useState(backend.url);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const modal = useRef(null);
  const abort = useRef(null);
  useEffect(() => {
    if (backend.open) {
      setUrl(backend.url); setError(''); setKey('');
      if (!modal.current?.open) modal.current?.showModal();
    } else {
      abort.current?.abort(); setBusy(false);setKey('');
      modal.current?.close();
    }
  }, [backend.open, backend.url]);
  useEffect(() => () => abort.current?.abort(), []);
  async function submit(event) {
    event.preventDefault();
    abort.current?.abort();
    const controller = new AbortController();abort.current = controller;
    const timer = setTimeout(() => controller.abort(), 15000);
    setBusy(true);setError('');
    try {await connectBackend(url, key, controller.signal);setKey('');}
    catch (err) {setError(err.name === 'AbortError' ? 'Koneksi melewati batas waktu atau dibatalkan. Periksa backend dan tunnel.' : err.message);}
    finally {clearTimeout(timer);setBusy(false);}
  }
  return <>
    <button className="backend-nav" onClick={openBackend}><span className={`backend-dot ${backend.ready ? 'connected' : ''}`} />Koneksi WMS <small>{backend.ready ? 'Terhubung' : 'Belum terhubung'}</small></button>
    <dialog ref={modal} className="backend-dialog" aria-labelledby="backend-title" onCancel={() => {abort.current?.abort();closeBackend();}} onClose={closeBackend}>
      <div className="backend-dialog-heading"><div><p className="eyebrow">KONEKSI DATA</p><h2 id="backend-title">Hubungkan backend WMS</h2></div><button aria-label="Tutup pengaturan koneksi" onClick={closeBackend}>×</button></div>
      <p className="backend-caption">Backend tetap berjalan di komputer Imam. Isi alamat tunnel dan kode akses dashboard untuk membaca data picking.</p>
      <form onSubmit={submit}>
        <label>URL backend<input aria-label="URL backend" placeholder="https://contoh.trycloudflare.com" value={url} onChange={event => setUrl(event.target.value)} autoComplete="url" spellCheck={false} /></label>
        <label>Kode akses dashboard<input aria-label="Kode akses dashboard" type="password" value={key} onChange={event => setKey(event.target.value)} autoComplete="off" spellCheck={false} placeholder="DASHBOARD_ACCESS_KEY dari .env lokal" maxLength={256} /></label>
        <p className="backend-hint">Gunakan DASHBOARD_ACCESS_KEY, bukan WMS Cookie. Kode akses hanya bertahan di memori tab; isi kembali setelah memuat ulang.</p>
        {error && <p className="alert error" role="alert">{error}</p>}
        <div className="backend-actions"><button type="submit" className="primary" disabled={busy}>{busy ? 'Memeriksa koneksi…' : 'Hubungkan'}</button>{backend.ready && <button type="button" onClick={disconnectBackend}>Putuskan koneksi</button>}</div>
      </form>
    </dialog>
  </>;
}
