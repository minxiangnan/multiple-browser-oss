import { useEffect, useRef, useState } from 'react';
import { Cable, FileKey2, KeyRound, UploadCloud, Check, Search, X, Plus, ChevronRight, Route, Pencil, Trash2, Activity } from 'lucide-react';
import { Choice } from './Choice';
import { networkLabel, type ExitInfo, type NetworkTestResult, type SavedNetwork, type NetworkProfile, type SshKey } from '../../shared/network';
import type { Container, WorkspaceState } from '../../shared/types';

function testSummary({ elapsed, exit }: NetworkTestResult) {
  const location = exit ? exit.ip + ' · ' + exit.country : '获取失败';
  return '连接成功 · 耗时 ' + elapsed + ' ms · 出口 IP ' + location;
}

interface DialogProps {
  workspace: WorkspaceState;
  container?: Container;
  onClose: () => void;
}

export function NetworkDialog({ workspace, container, onClose }: DialogProps) {
  const legacy = container?.network && 'host' in container.network ? container.network : undefined;
  const initial = container?.networkProfileId ?? (legacy ? 'legacy' : container?.network?.mode ?? 'system');
  const [selection, setSelection] = useState(initial);
  const [managing, setManaging] = useState(!container);
  const [action, setAction] = useState<'apply' | 'test' | null>(null);
  const busy = action !== null;
  const [testResult, setTestResult] = useState<NetworkTestResult>();
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const entry = workspace.networkProfiles.find((item) => item.id === selection);
  const profile = selection === 'legacy' ? legacy : entry?.profile;
  const missing = !entry && !['system', 'direct', 'legacy'].includes(selection);

  useEffect(() => {
    if (!container || managing) return;
    const element = dialog.current!;
    element.showModal();
    let active = true;
    if (selection === initial) void window.multiBrowser.networkStatus(container.id).then((message) => {
      if (active && message) setError(message);
    });
    return () => { active = false; element.close(); };
  }, [container?.id, managing]);

  if (managing || !container) {
    return <NetworkLibrary workspace={workspace} container={container} onClose={() => container ? setManaging(false) : onClose()}
      onSelect={(id) => { setSelection(id); setManaging(false); }} />;
  }

  async function run(task: 'apply' | 'test', target: Container) {
    setAction(task);
    setError('');
    setTestResult(undefined);
    try {
      if (task === 'test') {
        if (!profile) return;
        setTestResult(await window.multiBrowser.testNetwork({ profile }, entry?.id ?? { containerId: target.id }));
        return;
      }
      if (selection === 'system' || selection === 'direct') {
        await window.multiBrowser.updateNetwork(target.id, { profile: { mode: selection } });
      } else if (selection === 'legacy' && legacy) {
        await window.multiBrowser.updateNetwork(target.id, { profile: legacy });
      } else if (entry) {
        await window.multiBrowser.updateNetwork(target.id, { profileId: entry.id });
      }
      onClose();
    } catch (cause) {
      setError((task === 'test' ? '检测失败 · ' : '') + networkError(cause));
    } finally { setAction(null); }
  }

  return (
    <dialog ref={dialog} className="networkDialog" aria-labelledby="network-title" onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <form noValidate onSubmit={(event) => { event.preventDefault(); if (!busy && !missing) void run('apply', container); }}>
        <header><Cable size={20} /><div><h2 id="network-title">网络设置</h2><small>{container.name}</small></div></header>
        <fieldset disabled={busy}>
          <label>网络配置
            <Choice label="网络配置" value={selection} placeholder="配置缺失，请重新选择"
              options={[
                { value: 'system', label: '跟随系统 / 本机 TUN' }, { value: 'direct', label: '直连' },
                ...(legacy ? [{ value: 'legacy', label: `原容器配置 · ${networkLabel(legacy)} · ${legacy.host}:${legacy.port}` }] : []),
                ...workspace.networkProfiles.map((item) => ({ value: item.id, label: `${item.name} · ${networkLabel(item.profile)}` }))
              ]} onChange={(id) => { setSelection(id); setError(''); setTestResult(undefined); }} />
          </label>
          {profile && <div className="proxyCheck">
            <p>{profile.host.includes(':') ? `[${profile.host}]` : profile.host}:{profile.port}</p>
            <button type="button" className="keyButton" onClick={() => void run('test', container)}>
              <Activity size={16} />{action === 'test' ? '检测中…' : '代理检测'}
            </button>
          </div>}
          {!workspace.networkProfiles.length && <p>在网络配置库中添加代理或 SSH 隧道后，即可在这里选择。</p>}
          {legacy && selection !== 'legacy' && <p>应用后将替换此容器原有的独立配置。</p>}
        </fieldset>
        {testResult && <p role="status" className="networkSuccess">{testSummary(testResult)}</p>}
        {error && <p role="alert" className="networkError">{error}</p>}
        <div className="dialogActions">
          <button type="button" disabled={busy} onClick={() => { setError(''); setTestResult(undefined); setManaging(true); }}>网络配置库</button>
          <button type="button" disabled={busy} onClick={() => onClose()}>取消</button>
          <button type="submit" disabled={busy || missing} className="primaryAction">{action === 'apply' ? '正在应用…' : '保存并应用'}</button>
        </div>
      </form>
    </dialog>
  );
}

function networkError(cause: unknown) {
  const message = cause instanceof Error ? cause.message : '无法应用网络设置';
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function NetworkEditor({ workspace, selection, onClose }: {
  workspace: WorkspaceState;
  selection: string;
  onClose: (savedId?: string) => void;
}) {
  const entry = workspace.networkProfiles.find((item) => item.id === selection);
  const linked = entry ? workspace.containers.filter((item) => item.networkProfileId === entry.id) : [];
  const [name, setName] = useState(entry?.name ?? '');
  const [showFingerprint, setShowFingerprint] = useState(false);
  const current = entry?.profile;
  const remote = current && 'host' in current ? current : undefined;
  const ssh = current?.mode === 'ssh' ? current : undefined;
  const [mode, setMode] = useState<'proxy' | 'ssh'>(current?.mode ?? 'ssh');
  const [protocol, setProtocol] = useState<'http' | 'https' | 'socks5'>(current?.mode === 'proxy' ? current.protocol : 'http');
  const [host, setHost] = useState(remote?.host ?? '');
  const [port, setPort] = useState(String(remote?.port ?? 22));
  const [username, setUsername] = useState(remote?.username ?? '');
  const [auth, setAuth] = useState(ssh?.auth ?? 'password');
  const [keys, setKeys] = useState<SshKey[]>([]);
  const [keyId, setKeyId] = useState(ssh?.keyId ?? '');
  const [initialFile, setInitialFile] = useState<File>();
  const [showKeys, setShowKeys] = useState(false);
  const [pending, setPending] = useState<{ value: string; task: 'test' | 'save' }>();
  const [fingerprint, setFingerprint] = useState(ssh?.fingerprint ?? '');
  const [secret, setSecret] = useState<string>();
  const [action, setAction] = useState<'save' | 'test'>();
  const [testResult, setTestResult] = useState<NetworkTestResult>();
  const busy = !!action;
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    void window.multiBrowser.listSshKeys().then(setKeys).catch((cause) => setError(networkError(cause)));
  }, []);

  const savedSecret = remote?.credentialId && current?.mode === mode && host.trim().toLowerCase() === remote.host &&
    Number(port) === remote.port && username.trim() === remote.username &&
    (current.mode === 'proxy' ? current.protocol === protocol : ssh?.auth === auth && ssh.fingerprint === fingerprint.trim());
  async function run(task: 'save' | 'test', trusted = fingerprint.trim()): Promise<void> {
    setError('');
    setTestResult(undefined);
    setAction(task);
    setPending(undefined);
    const endpoint = { host, port: Number(port), username };
    const profile: NetworkProfile = mode === 'ssh'
      ? { mode, ...endpoint, auth, keyId: keyId || undefined, fingerprint: trusted }
      : { mode, ...endpoint, protocol };
    try {
      if (task === 'save' && !name.trim()) throw new Error('请输入配置名称');
      if (!host.trim()) throw new Error('请输入服务器地址');
      if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('端口范围为 1 至 65535');
      if (mode === 'ssh') {
        if (!username.trim()) throw new Error('请输入 SSH 用户名');
        if (auth === 'key' && !keyId) throw new Error('请选择私钥');
        if (auth === 'password' && !secret && !savedSecret) throw new Error('请输入 SSH 密码');
      }
      if (mode === 'ssh' && !trusted) {
        const value = await window.multiBrowser.sshFingerprint(host, Number(port));
        setPending({ value, task });
        return;
      }
      if (task === 'test') {
        setTestResult(await window.multiBrowser.testNetwork({ profile, secret }, entry?.id));
      } else {
        const saved = await window.multiBrowser.changeNetworkProfile({
          id: entry?.id, name, settings: { profile, secret }, testedExit: testResult?.exit
        });
        onClose(saved.networkProfiles.find((item) => item.name === name.trim())?.id);
      }
    } catch (cause) {
      setError((task === 'test' ? '连接失败 · ' : '') + networkError(cause));
    } finally { setAction(undefined); }
  }
  return (
    <dialog ref={dialog} className="networkDialog networkLibrary" aria-labelledby="network-title" onCancel={(event) => {
      event.preventDefault();
      if (busy) return;
      if (pending) setPending(undefined);
      else onClose();
    }}>
      <form noValidate onSubmit={(event) => { event.preventDefault(); if (!busy && !pending) void run('save'); }}>
        <header>
          <Cable size={22} /><h2 id="network-title">{entry ? '编辑配置' : '新增配置'}</h2>
          <button type="button" className="keyButton" disabled={busy || !!pending} onClick={() => setShowKeys(true)}>
            <KeyRound size={16} /> SSH 密钥管理
          </button>
        </header>
        <fieldset disabled={busy || !!pending} onChange={() => { setTestResult(undefined); setError(''); }}>
          <label>配置名称<input required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} /></label>
          {linked.length > 0 && <p>保存将切换 {linked.length} 个容器的线路，配置错误可能导致无法访问网页。受影响的容器（{linked.map((item) => item.name).join('、')}）。</p>}
          <label>连接方式<Choice label="连接方式" value={mode}
            options={[{ value: 'ssh', label: 'SSH 隧道' }, { value: 'proxy', label: '代理服务器' }] as const}
            onChange={(next) => {
              setMode(next);
              setPort(String(next === current?.mode && remote ? remote.port : next === 'ssh' ? 22 : protocol === 'socks5' ? 1080 : protocol === 'https' ? 443 : 8080));
              setSecret(undefined); setError(''); setTestResult(undefined);
            }} /></label>
          {mode === 'proxy' ? <label>代理协议<Choice label="代理协议" value={protocol}
            options={(['http', 'https', 'socks5'] as const).map((value) => ({ value, label: value.toUpperCase() }))}
            onChange={(next) => {
              setProtocol(next); setPort(next === 'socks5' ? '1080' : next === 'https' ? '443' : '8080');
              setSecret(undefined); setError(''); setTestResult(undefined);
            }} /></label> : <label>SSH 认证<Choice label="SSH 认证" value={auth}
            options={[{ value: 'password', label: '账号和密码' }, { value: 'key', label: '账号和私钥' }, { value: 'agent', label: '本机 SSH Agent' }] as const}
            onChange={(next) => { setAuth(next); setSecret(undefined); setError(''); setTestResult(undefined); }} /></label>}
          <div className="networkEndpoint"><label>服务器地址<input required value={host} placeholder="域名或 IP 地址" onChange={(event) => { setHost(event.target.value); setFingerprint(''); setSecret(undefined); }} /></label>
            <label>端口<input required inputMode="numeric" maxLength={5} value={port} onChange={(event) => { setPort(event.target.value); setFingerprint(''); setSecret(undefined); }} /></label></div>
          <label>用户名<input required={mode === 'ssh'} value={username} autoComplete="off" placeholder={mode === 'proxy' ? '无需认证时留空' : ''} onChange={(event) => { setUsername(event.target.value); setSecret(undefined); }} /></label>
          {mode === 'ssh' && auth === 'key' && <>
            <div className="keyPicker">
              <label>使用私钥<Choice label="使用私钥" value={keyId} placeholder={keyId ? '密钥缺失，请重新选择' : '请选择或导入私钥'}
                options={keys.map((key) => ({ value: key.id, label: `${key.name} · ${key.type}` }))}
                onChange={(id) => { setKeyId(id); setSecret(undefined); setTestResult(undefined); setError(''); }} /></label>
              <button type="button" className="keyButton" onClick={() => setShowKeys(true)}>＋ 新建密钥</button>
            </div>
            {!keyId && <KeyDrop onFile={(file) => { setInitialFile(file); setShowKeys(true); }} />}
          </>}
          {((mode === 'ssh' && auth === 'password') || (mode === 'proxy' && username)) && <label>密码
            <input type="password" autoComplete="new-password" value={secret ?? ''} required={mode === 'ssh' && auth === 'password' && !savedSecret}
              placeholder={savedSecret ? '已保存，留空沿用' : ''} onChange={(event) => setSecret(event.target.value || undefined)} />
          </label>}
          {mode === 'ssh' && <div className="fingerprintControl">
            <button type="button" aria-expanded={showFingerprint} onClick={() => setShowFingerprint(!showFingerprint)}>
              <ChevronRight size={14} />服务器指纹 · {fingerprint ? '已设置' : '首次连接时自动获取'}</button>
            {showFingerprint && <label>服务器主机密钥指纹<input value={fingerprint} placeholder="可选，粘贴 SHA256 指纹" onChange={(event) => {
              setFingerprint(event.target.value); setSecret(undefined);
            }} /></label>}
          </div>}
        </fieldset>
        {pending && <section className="hostTrust">
          <strong>信任 {host}:{port} 的主机密钥？</strong>
          <p>请与服务器管理员核对指纹，确认后将随配置保存。</p>
          <code>{pending.value}</code>
          <div className="dialogActions">
            <button type="button" onClick={() => setPending(undefined)}>返回</button>
            <button type="button" className="primaryAction" onClick={() => {
              setFingerprint(pending.value);
              void run(pending.task, pending.value);
            }}>信任并{pending.task === 'test' ? '测试' : '保存'}</button>
          </div>
        </section>}
        {testResult && <p className="networkSuccess" role="status">{testSummary(testResult)}</p>}
        {error && <p role="alert" className="networkError">{error}</p>}
        {!pending && <div className="dialogActions">
          <button type="button" title="通过当前线路访问 www.baidu.com" disabled={busy} onClick={() => void run('test')}>
            {action === 'test' ? '测试中…' : '测试连接'}
          </button>
          <button type="button" disabled={busy} onClick={() => onClose()}>取消</button>
          <button type="submit" disabled={busy} className="primaryAction">{action === 'save' ? '保存中…' : '保存配置'}</button></div>}
      </form>
      {showKeys && <KeyLibrary initialFile={initialFile} workspace={workspace} keys={keys} canSelect={mode === 'ssh' && auth === 'key'} onClose={() => { setInitialFile(undefined); setShowKeys(false); }}
        onUpdate={(items, imported) => {
          setKeys(items);
          if (imported && mode === 'ssh' && auth === 'key') {
            setInitialFile(undefined); setKeyId(imported); setSecret(undefined); setTestResult(undefined); setError(''); setShowKeys(false);
          } else if (keyId && !items.some((key) => key.id === keyId)) {
            setKeyId(''); setTestResult(undefined);
          }
        }} />}
    </dialog>
  );
}

function KeyDrop(props: { file?: File; onFile: (file: File) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const name = props.file?.name;
  const Icon = dragging ? UploadCloud : name ? Check : FileKey2;

  function select(files: FileList) {
    if (files.length !== 1) return setError('请一次选择一个私钥文件');
    const file = files[0];
    props.onFile(file);
    setError('');
  }

  return (
    <div className="keyFile">
      <input hidden ref={picker} type="file" aria-label="私钥文件" onChange={(event) => {
        if (event.target.files?.length) select(event.target.files);
        event.target.value = '';
      }} />
      <button type="button" aria-label="选择私钥文件" title={name} className="keyDrop" data-dragging={dragging} data-selected={!!name}
        onClick={() => picker.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          if (event.currentTarget.matches(':disabled') || !event.dataTransfer.types.includes('Files')) return;
          event.dataTransfer.dropEffect = 'copy';
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (event.currentTarget.matches(':disabled')) return;
          if (event.dataTransfer.items[0]?.webkitGetAsEntry()?.isDirectory) return setError('请选择文件，不能拖入文件夹');
          select(event.dataTransfer.files);
        }}>
        <span><Icon size={20} /></span>
        <strong>{dragging ? '松开以选择私钥' : name || '拖放私钥文件到这里'}</strong>
        <b>{name ? '更换文件' : '选择文件'}</b>
      </button>
      {error && <p className="networkError" role="alert">{error}</p>}
    </div>
  );
}

function KeyLibrary({ workspace, keys, initialFile, canSelect, onClose, onUpdate }: {
  initialFile?: File;
  workspace: WorkspaceState;
  keys: SshKey[];
  canSelect: boolean;
  onClose: () => void;
  onUpdate: (items: SshKey[], imported?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [file, setFile] = useState(initialFile);
  const [editing, setEditing] = useState<SshKey>();
  const [notice, setNotice] = useState('');
  const [removing, setRemoving] = useState('');
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function update(form: HTMLFormElement, id?: string) {
    const data = new FormData(form);
    setNotice('');
    setError('');
    setRemoving('');
    setBusy(true);
    try {
      if (editing) {
        const items = await window.multiBrowser.renameSshKey(editing.id, editing.name);
        onUpdate(items);
        setEditing(undefined);
        setNotice('已更新密钥别名，关联配置继续使用此密钥');
      } else if (id) {
        onUpdate(await window.multiBrowser.removeSshKey(id));
      } else {
        const name = String(data.get('name')).trim();
        if (!file) throw new Error('请选择私钥文件');
        const items = await window.multiBrowser.importSshKey(name, file, String(data.get('passphrase')));
        setFile(undefined);
        form.reset();
        setNotice(`已导入「${items.at(-1)?.name}」`);
        onUpdate(items, items.at(-1)?.id);
      }
    } catch (cause) {
      setError(networkError(cause));
    } finally { setBusy(false); }
  }

  return (
    <dialog ref={dialog} className="networkDialog keyLibrary" aria-labelledby="key-title" onCancel={(event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onClose();
    }}>
      <form noValidate onSubmit={(event) => { event.preventDefault(); if (!busy) void update(event.currentTarget); }}>
        <header><KeyRound size={20}/><h2 id="key-title">SSH 密钥管理</h2></header>
        <fieldset disabled={busy}>
          <label>密钥别名<input name="name" maxLength={60} placeholder="可自定义，留空自动生成" /></label>
          <label>私钥口令<input type="password" name="passphrase" autoComplete="new-password" placeholder="私钥未加密时留空" /></label>
          <KeyDrop file={file} onFile={(next) => { setFile(next); setError(''); }} />
          <p>私钥和口令加密保存在本机，导入后可在多个 SSH 配置中复用。</p>
          {keys.map((key) => {
            if (editing?.id === key.id) return <div className="keyRow" key={key.id}>
              <input autoFocus aria-label="新别名" required maxLength={60} value={editing.name}
                onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
              <button type="button" className="keyButton" onClick={() => setEditing(undefined)}>取消修改</button>
              <button type="submit" className="keyButton">保存别名</button>
            </div>;
            const linked = workspace.networkProfiles.filter(({ profile }) => profile.mode === 'ssh' && profile.keyId === key.id);
            return <div className="keyRow" key={key.id}>
              <div><strong>{key.name}</strong><p>{key.type} · {linked.length ? linked.map((item) => item.name).join('、') : '未使用'}</p></div>
              <button type="button" className="keyButton" disabled={!!editing} onClick={() => {
                setEditing(key); setError(''); setNotice(''); setRemoving('');
              }}>修改别名</button>
              {canSelect && <button type="button" className="keyButton" onClick={() => onUpdate(keys, key.id)}>使用此密钥</button>}
              <button type="button" className="keyButton removeKey" disabled={!!editing || linked.length > 0} onClick={(event) => {
                if (removing === key.id) void update(event.currentTarget.form!, key.id);
                else setRemoving(key.id);
              }}>{removing === key.id ? '确认删除' : '删除'}</button>
            </div>;
          })}
        </fieldset>
        {notice && <p className="networkSuccess" role="status">{notice}</p>}
        {error && <p className="networkError" role="alert">{error}</p>}
        <div className="dialogActions">
          <button type="button" disabled={busy} onClick={onClose}>返回配置</button>
          <button type="submit" disabled={busy || !!editing} className="primaryAction">{canSelect ? '导入并使用' : '导入私钥'}</button>
        </div>
      </form>
    </dialog>
  );
}

type ProfileCheck = { pending?: string; elapsed?: number; exit?: ExitInfo; error?: string };

function NetworkLibrary({ workspace, container, onClose, onSelect }: DialogProps & { onSelect: (id: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [exits, setExits] = useState<Record<string, ExitInfo>>({});
  const [checks, setChecks] = useState<Record<string, ProfileCheck>>({});
  const [progress, setProgress] = useState('');
  const [editor, setEditor] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [keys, setKeys] = useState<SshKey[] | null>(null);
  const [removing, setRemoving] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const query = search.trim().toLowerCase();
  const rows = workspace.networkProfiles.filter(({ name, profile }) =>
    `${name} ${networkLabel(profile)} ${profile.host}:${profile.port} ${profile.username}`.toLowerCase().includes(query));
  const selected = workspace.networkProfiles.find((item) => item.id === removing);

  useEffect(() => {
    if (editor !== null) return;
    const element = dialog.current!;
    element.showModal();
    let active = true;
    void window.multiBrowser.profileExits().then((results) => {
      if (active) setExits(results);
    }).catch(() => { if (active) setError('读取出口记录失败'); });
    return () => { active = false; element.close(); };
  }, [editor]);

  useEffect(() => {
    if (saved) dialog.current?.querySelector('.justSaved')?.scrollIntoView({ block: 'center' });
  }, [saved, workspace.networkProfiles.length]);

  function resetFeedback() {
    setMessage('');
    setError('');
    setRemoving('');
    setSaved('');
  }

  async function checkProfiles(single?: SavedNetwork) {
    const targets = single ? [single] : workspace.networkProfiles;
    if (busy || !targets.length) return;
    resetFeedback();
    setBusy(single ? 'single' : 'batch');
    setProgress(single ? '' : '0 / ' + targets.length);
    if (!single) {
      setSearch('');
      setChecks(Object.fromEntries(targets.map(item => [item.id, { pending: '排队中' }])));
    }
    let next = 0;
    let completed = 0;
    let failed = 0;
    async function worker() {
      while (dialog.current?.open && next < targets.length) {
        const item = targets[next++];
        setChecks(current => ({ ...current, [item.id]: { pending: '检测中…' } }));
        let check: ProfileCheck;
        try {
          const result = await window.multiBrowser.testNetwork({ profile: item.profile }, item.id);
          check = result.exit ? result : { elapsed: result.elapsed, error: '已连接，出口 IP 获取失败' };
          if (single && result.exit) setMessage(item.name + ' · ' + testSummary(result));
        } catch (cause) {
          check = { error: networkError(cause) };
        }
        if (!dialog.current?.open) return;
        if (single && check.error) setError(item.name + ' · ' + check.error);
        setChecks(current => ({ ...current, [item.id]: check }));
        if (check.error) failed++;
        completed++;
        if (!single) setProgress(completed + ' / ' + targets.length + ' · 成功 ' + (completed - failed) + ' · 失败 ' + failed);
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
    setBusy('');
  }

  async function manage(task: 'delete' | 'keys', item?: SavedNetwork) {
    resetFeedback();
    setProgress('');
    setBusy(item?.id ?? 'keys');
    try {
      if (task === 'keys') {
        setKeys(await window.multiBrowser.listSshKeys());
      } else if (item) {
        await window.multiBrowser.changeNetworkProfile({ deleteId: item.id });
        setMessage(`已删除「${item.name}」`);
      }
    } catch (cause) {
      setError(networkError(cause));
    } finally { setBusy(''); }
  }

  if (editor !== null) return <NetworkEditor workspace={workspace} selection={editor} onClose={(id) => {
    resetFeedback();
    if (id) {
      setProgress('');
      setChecks(current => {
        const updated = { ...current };
        delete updated[id];
        return updated;
      });
      setSearch('');
      setSaved(id);
      setMessage(editor ? '已更新配置' : '已添加配置');
    }
    setEditor(null);
  }} />;

  return <dialog ref={dialog} className="networkDialog networkLibrary profileList" aria-labelledby="library-title"
    onCancel={(event) => { event.preventDefault(); if (removing) setRemoving(''); else onClose(); }}>
    <header><Cable size={22} /><h2 id="library-title">网络配置库</h2><small>{workspace.networkProfiles.length} 条配置</small>
      {progress && <small role="status">{progress}</small>}
      <button className="listClose" aria-label="关闭网络配置库" onClick={onClose}><X size={18} /></button>
    </header>
    <div className="profileTools">
      <div className="profileSearch"><Search size={16} />
        <input aria-label="搜索配置" placeholder="搜索名称、协议、服务器或用户名" value={search}
          onChange={(event) => { setSearch(event.target.value); resetFeedback(); }} />
        {search && <button aria-label="清空搜索" onClick={() => setSearch('')}><X size={15}/></button>}
      </div>
      <button className="keyButton" disabled={!!busy || !workspace.networkProfiles.length} onClick={() => void checkProfiles()}>
        <Activity size={16}/>{busy === 'batch' ? '批量检测中…' : '批量检测'}
      </button>
      <button className="keyButton" disabled={!!busy} onClick={() => void manage('keys')}><KeyRound size={16}/> SSH 密钥管理</button>
      <button className="addProfile" disabled={!!busy} onClick={() => setEditor('')}><Plus size={16}/> 新增配置</button>
    </div>
    <div className="profileTable">
      <div className="profileLine profileHead"><span>配置名称</span><span>服务器</span><span>出口 IP / 国家及地区</span><span>连接延迟</span><span>使用容器</span><span>操作</span></div>
      {rows.map((item) => {
        const { id, profile, name } = item;
        const check = checks[id];
        const exit = check ? check.exit : exits[id];
        const linked = workspace.containers.filter((entry) => entry.networkProfileId === id);
        const endpoint = `${profile.host.includes(':') ? `[${profile.host}]` : profile.host}:${profile.port}`;
        return <div key={id} role="group" aria-label={name} data-failed={!!check?.error} className={`profileLine${id === saved ? ' justSaved' : ''}`}>
          <div className="profileName"><Route size={17}/><div><strong>{name}</strong><small>{networkLabel(profile)}</small></div></div>
          <div>{endpoint}<small>{profile.username}</small></div>
          <div className="profileExit">
            {check?.error ? <>检测失败<small>{check.error}</small></> : exit ? <>{exit.ip}<small>{exit.country}</small></> : <small>{check?.pending ?? '待检测'}</small>}
          </div>
          <span className="profileLatency">{check?.elapsed === undefined ? '—' : check.elapsed + ' ms'}</span>
          <span title={linked.map((entry) => entry.name).join('、')}>{linked.length} 个</span>
          <div className="profileActions">
            {container && <button disabled={!!busy} onClick={() => onSelect(id)}>选用</button>}
            <button className="testProfile" disabled={!!busy} onClick={() => void checkProfiles(item)}>
              <Activity size={14}/>{check?.error ? '重试' : '测试'}
            </button>
            <button disabled={!!busy} onClick={() => setEditor(id)}><Pencil size={14}/>编辑</button>
            <button className="removeProfile" disabled={!!busy || !!linked.length} title={linked.length ? '请先切换使用此配置的容器' : '删除配置'}
              onClick={() => { resetFeedback(); setRemoving(id); }}><Trash2 size={14}/>删除</button>
          </div>
        </div>;
      })}
      {!rows.length && <p className="emptyProfiles">{query ? '没有匹配的配置' : '暂无配置，点击「新增配置」添加 SSH 隧道或代理服务器。'}</p>}
    </div>
    {selected && <div className="removePrompt"><strong>确定删除「{selected.name}」？</strong>
      <button onClick={() => setRemoving('')}>取消</button>
      <button className="removeProfile" onClick={() => void manage('delete', selected)}>确认删除</button>
    </div>}
    {message && <p role="status" className="networkSuccess">{message}</p>}
    {error && <p role="alert" className="networkError">{error}</p>}
    {keys && <KeyLibrary workspace={workspace} keys={keys} canSelect={false} onClose={() => setKeys(null)} onUpdate={setKeys} />}
  </dialog>;
}
