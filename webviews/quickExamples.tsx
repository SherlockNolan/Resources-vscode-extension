import React, { useEffect, useState } from 'react'
import { tr } from '../src/i18n'
import { icon } from './common'

function metric(name: string, value: number, green = false) {
  return (
    <div className="qsMetric">
      <div>
        {name}
        <strong>{value}%</strong>
      </div>
      <div className="qsBar">
        <div style={{ width: value + '%', background: green ? 'var(--second)' : 'var(--accent)' }} />
      </div>
    </div>
  )
}
function Welcome() {
  return (
    <>
      <div className="qsWorkbench">
        <div className="qsTree">
          <div>
            {icon('device-desktop')}
            {tr('Local')}
          </div>
          <div>{icon('remote')}lab-gpu</div>
          <div className="qsChild">{icon('folder-opened')}training</div>
          <div>{icon('remote')}storage</div>
        </div>
        <div className="qsEditor">
          <div>{icon('file-code')}train.py</div>
          <code>
            <b>import</b> torch
            <br />
            batch_size = <em>64</em>
            <br />
            model.train()
          </code>
          <div>{icon('git-branch')}main</div>
        </div>
        <div>
          {metric('CPU', 42)}
          {metric('GPU 0', 76, true)}
          <small>26 / 48 GB</small>
        </div>
      </div>
      <div className="qsStatus">
        {icon('radio-tower')}
        {tr('SSH Tunnels')}
        <span>lab-gpu:8888 → localhost:8888</span>
      </div>
    </>
  )
}

function Files({ frame }: { frame: number }) {
  const messages = ['Select config.yaml', 'Copy', 'Switch to lab-gpu', 'Paste', 'Transfer complete']
  return (
    <>
      <div className="qsSplit">
        {[false, true].map((remote) => (
          <div key={String(remote)} className="qsTree">
            <div className={(remote ? frame >= 2 : frame < 2) ? 'qsAccent' : ''}>
              {icon(remote ? 'remote' : 'device-desktop')}
              <strong>{remote ? 'lab-gpu' : tr('Local')}</strong>
            </div>
            <code>{remote ? '~/training' : 'D:\\Projects\\training'}</code>
            <div>{icon('file-code')}train.py</div>
            <div
              className={'qsFile ' + ((!remote && frame < 2) || (remote && frame >= 3) ? 'qsSelected' : '')}
              style={{ opacity: remote && frame < 3 ? 0 : 1 }}
            >
              {icon('file')}config.yaml{remote && frame === 4 && icon('check')}
            </div>
            <div>{icon('file-binary')}model.pt</div>
          </div>
        ))}
      </div>
      <div className="qsStatus">
        {icon(['selection', 'copy', 'arrow-right', 'clippy', 'check'][frame])}
        {tr(messages[frame])}
        <span>{frame === 1 ? 'Ctrl+C' : frame === 3 ? 'Ctrl+V' : frame === 4 ? '1 / 1' : ' '}</span>
      </div>
    </>
  )
}

function SSH() {
  return (
    <div className="qsTree qsServers">
      <div>
        {icon('device-desktop')}
        {tr('Local')}
        <small>{tr('Available')}</small>
      </div>
      <div>
        {icon('chevron-down')}
        <strong>{tr('SSH Servers')}</strong>
      </div>
      <div className="qsChild qsSelected">
        {icon('remote')}lab-gpu
        <small>
          {tr('Connected')} <b className="qsOk">●</b>
        </small>
      </div>
      <div className="qsChild qsHome">{icon('home')}/home/demo</div>
      <div className="qsChild qsHome">{icon('folder')}/</div>
      {['storage', 'workstation'].map((name) => (
        <div key={name} className="qsChild">
          {icon('remote')}
          {name}
          <small>{tr('Offline')}</small>
        </div>
      ))}
    </div>
  )
}

function Monitor({ frame }: { frame: number }) {
  return (
    <>
      <div className="qsSplit qsMonitor">
        <div>
          {metric('CPU', 42)}
          {metric('RAM', 58, true)}
          {metric(tr('Disk'), 68)}
        </div>
        <div className={frame > 0 ? 'qsFocus' : ''}>
          <div className="qsLine">
            <strong>GPU 0</strong>
            <small>RTX A6000</small>
          </div>
          {metric(tr('Util'), 0)}
          {metric(tr('VRAM'), 54, true)}
          <div className="qsLine">
            26 / 48 GB{' '}
            <span className={frame === 2 ? 'qsSelected' : 'qsAccent'}>
              {icon('link-external')}
              {tr('View Procs')}
            </span>
          </div>
        </div>
      </div>
      <div className="qsStatus" key={frame >= 3 ? 'job' : 'status'}>
        {frame >= 3 ? (
          <>
            {icon('terminal')}
            <strong>python train.py</strong>
            <span>demo · PID 2184 · 26 GB</span>
          </>
        ) : (
          <>
            {icon('pulse')}
            {tr(frame === 0 ? 'Overview' : frame === 1 ? 'GPU 0 holds 26 GB' : 'View Procs')}
          </>
        )}
      </div>
    </>
  )
}

function Git({ frame }: { frame: number }) {
  return (
    <>
      <div className="qsHistory">
        <div className="qsTree">
          <small>{tr('Graph')} · main</small>
          <div className="qsSelected">
            {icon('git-commit')}
            {tr('Update training config')}
          </div>
          <div>
            {icon('git-commit')}
            {tr('Initial training setup')}
          </div>
        </div>
        <div className="qsTree">
          <small>{tr('Changed Files')}</small>
          <div className={frame >= 1 ? 'qsSelected' : ''}>
            {icon('file-code')}train.py{' '}
            <span>
              <b className="qsOk">+1</b> <b className="qsRemove">−1</b>
            </span>
          </div>
        </div>
      </div>
      <div className="qsDiff">
        {frame < 2 ? (
          <div className="qsDiffHint">
            {icon(frame === 0 ? 'git-commit' : 'file-code')}
            {tr(frame === 0 ? 'Select a commit' : 'Choose a changed file')}
          </div>
        ) : (
          <>
            <div className="qsLine">
              {icon('diff')}train.py<small>{tr(frame >= 3 ? 'Side by Side' : 'Inline')}</small>
            </div>
            <div className={frame >= 3 ? 'qsSplitDiff' : ''} key={frame >= 3 ? 'split' : 'inline'}>
              <code>− batch_size = 32</code>
              <code>+ batch_size = 64</code>
            </div>
          </>
        )}
      </div>
    </>
  )
}

function Tools() {
  return (
    <>
      {['lab-gpu', 'workstation'].map((host, i) => (
        <div className="qsForward" key={host}>
          <span>
            {icon('server')}
            {host}:8888
          </span>
          {icon('arrow-right')}
          <span>localhost:{8888 + i}</span>
          <small>
            <b className="qsOk">●</b> {tr('Running')}
          </small>
        </div>
      ))}
      <div className="qsTools">
        {[
          ['terminal', 'Terminal', 'Open a shell in this folder'],
          ['server-process', 'Services', 'Manage systemd services'],
          ['calendar', 'Scheduled Tasks', 'Edit your crontab'],
          ['run-all', 'Batch Commands', 'Run on selected servers'],
        ].map(([glyph, name, hint]) => (
          <div key={name}>
            {icon(glyph)}
            <strong>{tr(name)}</strong>
            <small>{tr(hint)}</small>
          </div>
        ))}
      </div>
    </>
  )
}

const captions: Record<string, string> = {
  Welcome: 'training',
  Files: 'config.yaml',
  SSH: '~/.ssh/config',
  Monitor: 'lab-gpu',
  Git: 'training',
  'Server tools': 'Jupyter',
}

export function Example({ name, glyph, active }: { name: string; glyph: string; active: boolean }) {
  const animated = ['Files', 'Monitor', 'Git'].includes(name)
  const [frame, setFrame] = useState(0)
  const [paused, setPaused] = useState(false)
  const [replay, setReplay] = useState(0)
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (!active || !animated) return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(media.matches || document.body.classList.contains('vscode-reduce-motion'))
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    media.addEventListener('change', update)
    return () => {
      observer.disconnect()
      media.removeEventListener('change', update)
    }
  }, [active, animated])
  useEffect(() => {
    if (!active || !animated || paused || reduced) return
    const timer = window.setInterval(() => setFrame((f) => (f + 1) % 5), 1200)
    return () => window.clearInterval(timer)
  }, [active, animated, paused, reduced, replay])
  const current = reduced ? 4 : frame
  const playLabel = tr(paused ? 'Resume demo' : 'Pause demo')
  return (
    <div className="qsExample" data-frame={current}>
      <div className="qsExampleTitle">
        {icon(glyph)}
        {captions[name]}
        <span>{tr('Example')}</span>
        {animated && !reduced && (
          <>
            <button aria-label={playLabel} title={playLabel} onClick={() => setPaused(!paused)}>
              {icon(paused ? 'play' : 'debug-pause')}
            </button>
            <button
              aria-label={tr('Replay demo')}
              title={tr('Replay demo')}
              onClick={() => {
                setFrame(0)
                setPaused(false)
                setReplay((n) => n + 1)
              }}
            >
              {icon('debug-restart')}
            </button>
          </>
        )}
      </div>
      <div aria-live="off">
        {name === 'Welcome' && <Welcome />}
        {name === 'Files' && <Files frame={current} />}
        {name === 'SSH' && <SSH />}
        {name === 'Monitor' && <Monitor frame={current} />}
        {name === 'Git' && <Git frame={current} />}
        {name === 'Server tools' && <Tools />}
      </div>
    </div>
  )
}
