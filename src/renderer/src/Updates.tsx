import { useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, RotateCw } from 'lucide-react';
import type { UpdateStatus } from '../../shared/update';

export function useUpdateStatus() {
  const [status, setStatus] = useState<UpdateStatus>();
  useEffect(() => {
    const unsubscribe = window.multiBrowser.onUpdateChanged(setStatus);
    void window.multiBrowser.updateStatus().then(initial => setStatus(current => current ?? initial));
    return unsubscribe;
  }, []);
  return status;
}

export function UpdateButton({ status, onOpen }: { status: UpdateStatus; onOpen: () => void }) {
  const { phase, percent, version, message } = status;
  if (status.rollback) return <button className="releaseButton" onClick={onOpen}>更新失败</button>;
  if (phase !== 'available' && phase !== 'downloading' && phase !== 'ready') return null;
  const Icon = phase === 'ready' ? RotateCw : ArrowUpCircle;
  const label = phase === 'ready' ? '重启更新' : phase === 'downloading' ? '下载中 ' + percent + '%'
    : message ? '重试下载' : '更新';
  return <button className="releaseButton" data-ready={phase === 'ready'} aria-live="polite"
    title={message || 'Multi Browser ' + version} disabled={phase === 'downloading'}
    onClick={() => phase === 'ready' ? onOpen() : void window.multiBrowser.downloadUpdate()}>
    <Icon size={15} />{label}
  </button>;
}

export function UpdateDialog({ status, onClose }: { status: UpdateStatus; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const { phase, version, current, percent } = status;
  const labels = {
    idle: '检查更新', checking: '正在检查更新…', latest: '已是最新版本', error: '更新失败',
    available: '发现新版本 ' + version, downloading: '正在下载 ' + version + ' · ' + percent + '%',
    ready: '版本 ' + version + ' 已下载', installing: '正在安装更新…'
  };
  async function install() {
    setSaving(true);
    setError('');
    try { await window.multiBrowser.installUpdate(); }
    catch (cause) {
      setError(cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '更新失败，请重试。');
    } finally { setSaving(false); }
  }
  return <dialog ref={dialog} className="networkDialog" aria-labelledby="release-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <header><ArrowUpCircle size={22}/><h2 id="release-title" aria-live="polite">{labels[phase]}</h2></header>
    <p>当前版本 {current} · GitHub Releases</p>
    {phase === 'ready' && <p>重启将关闭所有容器并覆盖安装，请先保存网页中未提交的内容。</p>}
    {(error || status.message) && <p role="alert" className="networkError">{error || status.message}</p>}
    <div className="dialogActions">
      <button disabled={saving} onClick={onClose}>{phase === 'ready' ? '稍后' : '关闭'}</button>
      {phase === 'available' && <button className="primaryAction" onClick={() => void window.multiBrowser.downloadUpdate()}>
        {status.message ? '重试下载' : '更新'}
      </button>}
      {phase === 'ready' && <button className="primaryAction" disabled={saving} onClick={() => void install()}>重启更新</button>}
      {phase === 'error' && <button className="primaryAction" onClick={() => void window.multiBrowser.checkForUpdates()}>重新检查</button>}
    </div>
  </dialog>;
}
