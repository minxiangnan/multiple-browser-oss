import { Moon, MoonStar, Sun } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SleepMarker, SleepStatus } from '../../shared/types';

export function useSleepMarkers() {
  const [markers, setMarkers] = useState<Record<string, SleepMarker>>({});
  useEffect(() => {
    let current = true;
    const unsubscribe = window.multiBrowser.onSleepChanged(next => {
      current = false;
      setMarkers(next);
    });
    void window.multiBrowser.sleepMarkers().then(next => { if (current) setMarkers(next); });
    return () => { current = false; unsubscribe(); };
  }, []);
  return markers;
}

const labels = { deep: '深度休眠', light: '轻度休眠', awake: '未休眠', unloaded: '未加载', checking: '休眠检查中' };

export function SleepIcon({ marker }: { marker: SleepMarker }) {
  const Icon = marker.state === 'deep' ? MoonStar : Moon;
  return <Icon size={16} className={'sleepIcon ' + marker.state} role="img" aria-label={labels[marker.state]} />;
}

function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return seconds + ' 秒';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + ' 分 ' + seconds % 60 + ' 秒';
  return Math.floor(minutes / 60) + ' 小时 ' + minutes % 60 + ' 分';
}

export function SleepTooltip({ id, dismiss }: { id: string; dismiss: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<SleepStatus>();
  useEffect(() => {
    let active = true;
    let timer = setTimeout(update, 350);
    async function update() {
      const next = await window.multiBrowser.containerSleep(id, 'status');
      if (!active) return;
      setStatus(next);
      timer = setTimeout(update, 1000);
    }
    return () => { active = false; clearTimeout(timer); };
  }, [id]);

  useLayoutEffect(() => {
    const el = card.current;
    const row = el?.closest('.containerRow');
    const list = row?.closest('.groupList');
    if (!el || !row || !list) return;
    const bounds = list.getBoundingClientRect();
    const anchor = row.getBoundingClientRect();
    el.style.width = Math.min(bounds.width - 24, 280) + 'px';
    el.style.left = bounds.left + 10 + 'px';
    el.style.top = (anchor.bottom + 5 + el.offsetHeight <= bounds.bottom
      ? anchor.bottom + 5 : Math.max(bounds.top, anchor.top - el.offsetHeight - 5)) + 'px';
    list.addEventListener('scroll', dismiss);
    window.addEventListener('resize', dismiss);
    return () => {
      list.removeEventListener('scroll', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [status, dismiss]);

  if (!status) return null;
  const now = Date.now();
  return <div ref={card} role="tooltip" className="networkTooltip sleepTooltip">
    <strong>{status.since ? <MoonStar size={16} /> : <Sun size={16} />}{labels[status.state]}</strong>
    <span>{status.reason}</span>
    {status.since && <>
      <small>休眠时间</small><b>{new Date(status.since).toLocaleString('zh-CN', { hour12: false })}</b>
      <small>已休眠</small><b>{duration(now - status.since)}</b>
    </>}
    {status.nextAt && <><small>下次检查</small><b>{duration(status.nextAt - now)}后</b></>}
  </div>;
}

export function SleepMenuAction({ id, sleeping, onClose }: { id: string; sleeping: boolean; onClose: () => void }) {
  const [status, setStatus] = useState<SleepStatus>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    void window.multiBrowser.containerSleep(id, 'status').then(setStatus);
    return () => { mounted.current = false; };
  }, [id]);
  const wake = sleeping || status?.state === 'unloaded';
  async function run() {
    setBusy(true);
    setMessage('');
    try {
      const result = await window.multiBrowser.containerSleep(id, wake ? 'wake' : 'sleep');
      if (!mounted.current) return;
      if (wake || result.state === 'deep') onClose();
      else setMessage(labels[result.state] + ' · ' + result.reason);
    } catch {
      setMessage('操作失败，请稍后重试');
    } finally { setBusy(false); }
  }
  return <>
    <button role="menuitem" type="button" onClick={run} disabled={busy || !status}>
      {wake ? <Sun size={14} /> : <MoonStar size={14} />}
      {busy ? '处理中…' : wake ? '唤醒容器' : '手动休眠'}
    </button>
    {message && <div className="sleepFeedback" role="status">{message}</div>}
  </>;
}
