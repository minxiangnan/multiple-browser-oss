import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Box, Eye, EyeOff, LockKeyhole, ShieldCheck, X } from 'lucide-react';
import type { StartupLockApi } from '../../preload';

function PasswordField({ name, label, focus }: { name: string; label: string; focus?: boolean }) {
  const [visible, setVisible] = useState(false);
  const Visibility = visible ? EyeOff : Eye;
  return <div className="passwordField">
    <label htmlFor={name}>{label}</label>
    <div>
      <input id={name} name={name} type={visible ? 'text' : 'password'} autoFocus={focus}
        spellCheck={false} autoComplete={name === 'current' ? 'current-password' : 'new-password'} />
      <button type="button" aria-label={(visible ? '隐藏' : '显示') + label}
        onClick={() => setVisible(!visible)}><Visibility size={17} /></button>
    </div>
  </div>;
}

export function UnlockWindow({ lock }: { lock: StartupLockApi }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const field = event.currentTarget.elements.namedItem('current') as HTMLInputElement;
    if (!field.value) return setError('请输入启动密码。');
    setBusy(true);
    setError('');
    try {
      const message = await lock.unlock(field.value);
      if (message) {
        setError(message);
        field.value = '';
        field.focus();
      }
    } catch { setError('解锁失败，请重试。'); }
    finally { setBusy(false); }
  }
  return <main className="unlockWindow">
    <header className="brand">
      <div className="brandMark"><Box size={16} /></div><span>Multi Browser</span>
      <button type="button" aria-label="关闭" onClick={() => void lock.close()}><X size={17} /></button>
    </header>
    <form noValidate onSubmit={submit}>
      <div className="unlockSymbol"><LockKeyhole size={25} /></div>
      <h1>解锁工作区</h1>
      <PasswordField name="current" label="启动密码" focus />
      <div className="passwordError" role="alert">{error}</div>
      <div className="dialogActions"><button disabled={busy} type="submit" className="primaryAction">
        {busy ? '正在验证…' : '解锁'}
      </button></div>
    </form>
  </main>;
}

export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [enabled, setEnabled] = useState<boolean>();
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    void window.multiBrowser.passwordEnabled().then(setEnabled, () => setError('无法读取密码设置。'));
    return () => element.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || enabled === undefined) return;
    const data = new FormData(event.currentTarget);
    const current = String(data.get('current') ?? '');
    const next = String(data.get('next') ?? '');
    if (enabled && !current) return setError('请输入当前密码。');
    if (!remove && !next.trim()) return setError('请输入新密码。');
    if (!remove && next !== data.get('repeat')) return setError('两次输入的密码不一致。');
    setBusy(true);
    setError('');
    try {
      const message = await window.multiBrowser.changePassword(current, remove ? null : next);
      if (message) setError(message);
      else setSuccess(remove ? '已关闭启动密码，下次打开将直接进入工作区。' : '启动密码已保存，下次打开时需要输入密码。');
    } catch { setError('保存失败，请重试。'); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="networkDialog passwordDialog" aria-labelledby="password-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><ShieldCheck size={22} /><h2 id="password-title">启动密码</h2></header>
    {success ? <>
      <p role="status">{success}</p>
      <div className="dialogActions"><button type="button" className="primaryAction" onClick={onClose}>完成</button></div>
    </> : <form noValidate onSubmit={submit}>
      {enabled !== undefined && <fieldset key={String(remove)} disabled={busy}>
        <p>{remove ? '关闭后，任何能打开此应用的人都能进入工作区。请验证当前密码。'
          : '重新打开工作区时需要密码。密码无法找回，请妥善保管。'}</p>
        {enabled && <PasswordField name="current" label="当前密码" focus />}
        {!remove && <>
          <PasswordField name="next" label="新密码" focus={!enabled} />
          <PasswordField name="repeat" label="确认新密码" />
        </>}
        {enabled && <button className="passwordMode" type="button" onClick={() => { setRemove(!remove); setError(''); }}>
          {remove ? '返回修改密码' : '关闭启动密码'}
        </button>}
      </fieldset>}
      {error && <div className="passwordError" role="alert">{error}</div>}
      <div className="dialogActions">
        <button type="button" disabled={busy} onClick={onClose}>取消</button>
        <button className={remove ? 'dangerTextAction' : 'primaryAction'} type="submit" disabled={busy || enabled === undefined}>
          {busy ? '处理中…' : remove ? '确认关闭' : enabled ? '修改密码' : '设置密码'}
        </button>
      </div>
    </form>}
  </dialog>;
}
