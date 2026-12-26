import React, { useState } from 'react'
import { tr } from '../src/i18n'
import { icon, send, useMessages } from './common'
import './quickStart.css'

const steps = [
  {
    name: 'Welcome',
    glyph: 'sparkle',
    title: 'Welcome to Resources',
    text: 'Browse files, review Git history and check GPU usage without switching windows. Start locally or choose an SSH host when you need it.',
    hint: 'You can close this tour at any time. Run Resources: Quick Start from the Command Palette to see it again.',
    action: 'guide',
    label: 'Read the user guide',
  },
  {
    name: 'Files',
    glyph: 'files',
    title: 'Work across folders',
    text: 'In Locations, right-click a folder and choose Open File Browser. Drag two tabs side by side to copy files between your computer and connected Linux servers.',
    hint: 'Press Ctrl+L to type a path, then Tab to complete it. Save frequent folders together in a workspace profile.',
    options: [
      ['files.integrateInExplorer', 'Show Files in Explorer'],
      ['files.autoReveal', 'Follow the active editor'],
    ],
    action: 'files',
    label: 'Show Locations',
  },
  {
    name: 'SSH',
    glyph: 'remote',
    title: 'Connect on your terms',
    text: 'Select an alias under SSH Servers. Resources uses system OpenSSH, your keys, SSH agent and jump hosts. Files and monitoring need a login that works without a password prompt.',
    hint: 'Already in a Remote-SSH window? Files uses that connection. Install the Remote Helper in a trusted window for Monitor and Git. Other hosts stay offline.',
    options: [['sshConfig', 'SSH configuration file']],
    action: 'files',
    label: 'Show SSH servers',
  },
  {
    name: 'Monitor',
    glyph: 'pulse',
    title: 'Find out what is running',
    text: 'Choose a machine in Monitor to start sampling. Check CPU, memory and storage, then use View Procs on a GPU to find the jobs holding its memory.',
    hint: 'A trusted Remote-SSH window with the helper can start monitoring its current host automatically. Adjust that behavior or the refresh intervals below.',
    options: [
      ['interval', 'Foreground refresh'],
      ['backgroundInterval', 'Background refresh'],
      ['remote.autoMonitor', 'Auto-monitor current Remote-SSH host'],
    ],
    action: 'monitor',
    label: 'Show Monitor',
  },
  {
    name: 'Git',
    glyph: 'source-control',
    title: 'Review changes in place',
    text: 'Open a repository from Files or Source Control. Select a commit and a changed file to see its diff beside the history. Stage whole files or just the lines you want.',
    hint: 'Git runs on the machine that holds the checkout. Use Accounts and Access to review credentials for fetching and pushing.',
    options: [
      ['git.authorization', 'Git credentials'],
      ['git.autoFetch', 'Automatic fetch'],
    ],
    action: 'git',
    label: 'Open Source Control',
  },
  {
    name: 'Server tools',
    glyph: 'radio-tower',
    title: 'Reach a remote service',
    text: 'In SSH Tunnels, choose Forward a Port and select a server. Enter the port your service listens on. Auto picks a free local port if the same number is already in use.',
    hint: 'From Monitor you can also open a terminal, manage supported Linux services and scheduled tasks, or run a command on selected servers.',
    action: 'tunnels',
    label: 'Open SSH Tunnels',
  },
]

function Example({ step }: { step: number }) {
  const gpu = (name: string, used: number, color: string) => (
    <div className="qsMetric">
      <div>
        <strong>{name}</strong>
        <span>{used}%</span>
      </div>
      <div className="qsBar">
        <div style={{ width: used + '%', background: color }} />
      </div>
    </div>
  )
  return (
    <div className="qsExample">
      <div className="qsExampleTitle">
        {icon(steps[step].glyph)}
        {['lab-gpu', 'lab-gpu  /  home  /  demo', '~/.ssh/config', 'lab-gpu', 'train.py', 'Jupyter'][step]}
        <span>{tr('Example')}</span>
      </div>
      {step === 0 && (
        <div className="qsSplit">
          <div className="qsTree">
            <div>
              {icon('chevron-down')}
              {icon('folder-opened')} training
            </div>
            <div>{icon('file-code')} train.py</div>
            <div>{icon('source-control')} main</div>
          </div>
          <div>
            {gpu('CPU', 42, 'var(--accent)')}
            {gpu('GPU 0', 76, 'var(--second)')}
          </div>
        </div>
      )}
      {step === 1 && (
        <div className="qsPath">
          <code>
            /home/demo/tr<strong>aining/</strong>
          </code>
          <div>
            {icon('folder')}training/<kbd>Tab</kbd>
          </div>
          <div>{icon('folder')}training-data/</div>
        </div>
      )}
      {step === 2 && (
        <pre>
          <b>Host</b> lab-gpu{'\n'} HostName gpu.example.org{'\n'} User demo{'\n'} IdentityFile
          ~/.ssh/id_ed25519
        </pre>
      )}
      {step === 3 && (
        <div className="qsSplit">
          <div>
            {gpu('GPU 0', 76, 'var(--accent)')}
            {gpu(tr('VRAM'), 54, 'var(--second)')}
          </div>
          <div className="qsTree">
            <div>{icon('chip')} RTX A6000</div>
            <div>26 / 48 GB</div>
            <div>{icon('terminal')} train.py</div>
          </div>
        </div>
      )}
      {step === 4 && (
        <div className="qsDiff">
          <code>− batch_size = 32</code>
          <code>+ batch_size = 64</code>
        </div>
      )}
      {step === 5 && (
        <div className="qsForward">
          <span>{icon('server')}lab-gpu:8888</span>
          {icon('arrow-right')}
          <span>{icon('device-desktop')}127.0.0.1:8889</span>
        </div>
      )}
    </div>
  )
}

function valueOf(key: string, value: unknown) {
  if (value === undefined) return ''
  if (key === 'sshConfig') return value ? tr('Custom path') : '~/.ssh/config'
  if (typeof value === 'boolean') return value ? tr('Enabled') : tr('Disabled')
  if (typeof value === 'number') return tr('{0} s', value)
  const choices: Record<string, string> = {
    auto: 'Automatic',
    server: 'On the server',
    local: 'Local',
    open: 'On open',
    manual: 'Manual',
    periodic: 'Periodic',
  }
  return tr(choices[String(value)] || 'Custom')
}

export function QuickStart() {
  const [step, setStep] = useState(0)
  const [values, setValues] = useState<Record<string, unknown>>({})
  useMessages((message) => {
    if (message.type === 'settings') setValues(message.values)
  })
  const page = steps[step]
  const last = step === steps.length - 1
  const go = (index: number) => {
    setStep(Math.max(0, Math.min(steps.length - 1, index)))
    window.scrollTo(0, 0)
  }
  return (
    <main
      className="qs"
      onKeyDown={(e) => {
        if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          go(step + (e.key === 'ArrowRight' ? 1 : -1))
        }
      }}
    >
      <div className="qsLayout">
        <div className="qsRail">
          <div className="qsBrand">{icon('layers')}Resources</div>
          <nav aria-label={tr('Quick Start')}>
            {steps.map((item, i) => (
              <button
                key={item.name}
                aria-label={tr(item.name)}
                onClick={() => go(i)}
                aria-current={step === i ? 'step' : undefined}
                title={tr(item.name)}
              >
                {icon(item.glyph)}
                <span>{tr(item.name)}</span>
              </button>
            ))}
          </nav>
          <button className="qsSettings" onClick={() => send('settings')}>
            {icon('settings-gear')}
            {tr('Extension Settings')}
          </button>
        </div>
        <div className="qsContent">
          <div className="qsHeader">
            <span>{tr('Quick Start')}</span>
            <span>
              {step + 1} / {steps.length}
            </span>
            <button onClick={() => send('close')}>{tr('Skip')}</button>
          </div>
          <div className="qsProgress">
            <div style={{ transform: `scaleX(${(step + 1) / steps.length})` }} />
          </div>
          <div className="qsPages" aria-live="polite">
            {steps.map((item, i) => (
              <div className="qsPage" key={item.name} inert={i !== step}>
                <div>
                  <h1>{tr(item.title)}</h1>
                  <p>{tr(item.text)}</p>
                </div>
                <Example step={i} />
                <p>{tr(item.hint)}</p>
                {item.options?.map(([key, label]) => (
                  <button
                    className="qsOption"
                    key={key}
                    title={'personalResources.' + key}
                    onClick={() => send('setting', { key })}
                  >
                    {icon('settings-gear')}
                    <span>{tr(label)}</span>
                    <strong>{valueOf(key, values[key])}</strong>
                    {icon('chevron-right')}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="qsActions">
            <button className="qsLink" onClick={() => send(page.action)}>
              {tr(page.label)}
              {icon('link-external')}
            </button>
            <button className="qsBack" disabled={step === 0} onClick={() => go(step - 1)}>
              {tr('Back')}
            </button>
            <button className="primary" autoFocus onClick={() => (last ? send('close') : go(step + 1))}>
              {last ? tr('Finish') : tr('Next')}
              {icon(last ? 'check' : 'arrow-right')}
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
