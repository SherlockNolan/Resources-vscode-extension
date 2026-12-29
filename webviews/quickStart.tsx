import React, { useState } from 'react'
import { tr } from '../src/i18n'
import { setupKeys, type SetupValues, type SetupKey } from '../src/quickSetup'
import { icon, send, useMessages } from './common'
import { Example } from './quickExamples'
import './quickStart.css'

const steps: {
  name: string
  glyph: string
  title: string
  text: string
  hint: string
  action: string
  label: string
  option?: SetupKey
}[] = [
  {
    name: 'Welcome',
    glyph: 'sparkle',
    title: 'One window. All your machines.',
    text: 'Edit train.py on lab-gpu and watch the run beside your code. Your local project stays open.',
    hint: 'Transfer files, review Git changes and reach remote services in VS Code. This tour uses offline samples.',
    action: 'guide',
    label: 'Read the user guide',
  },
  {
    name: 'Files',
    glyph: 'files',
    title: 'Your files, side by side.',
    text: 'Right-click a folder in the sidebar and choose Open in Resources Files. Split two tabs to copy files between local and remote folders or across Linux servers.',
    hint: 'Each tab has its own history. Press Ctrl+L to type a path and Tab to complete it. Save folders from multiple machines in one workspace profile.',
    action: 'files',
    label: 'Open Files',
    option: 'files.integrateInExplorer',
  },
  {
    name: 'SSH',
    glyph: 'remote',
    title: 'Connect only when you need to.',
    text: 'Pick an alias from ~/.ssh/config. System OpenSSH uses your keys, ssh-agent and jump hosts. Other servers stay offline.',
    hint: 'Files and Monitor share a session. In a Remote-SSH, WSL or Dev Container window, Files reuses the connection. Install Remote Helper in a trusted workspace for Monitor and Git.',
    action: 'sshConfig',
    label: 'Open SSH Config',
  },
  {
    name: 'Monitor',
    glyph: 'pulse',
    title: "Know what's running.",
    text: 'GPU usage is 0%. What’s holding 26 GB of memory? Choose View Procs to find out.',
    hint: 'Track local or remote Windows and Linux resource trends. Choose Copy Env Var and select GPUs to copy a CUDA_VISIBLE_DEVICES command.',
    action: 'monitor',
    label: 'Open Monitor',
    option: 'interval',
  },
  {
    name: 'Git',
    glyph: 'source-control',
    title: 'From commit history to individual lines.',
    text: 'Open a local or remote repository. Pick a commit in the branch graph, then a changed file.',
    hint: 'Compare changes inline or side by side in the embedded Monaco diff. Stage whole files or individual lines for your next commit.',
    action: 'git',
    label: 'Open Source Control',
    option: 'git.autoFetch',
  },
  {
    name: 'Server tools',
    glyph: 'radio-tower',
    title: 'Bring remote services closer.',
    text: 'Two Jupyter servers share port 8888 on different hosts. Forward both in SSH Tunnels and open their local addresses.',
    hint: 'Auto uses the same local port if available, or picks a free one.',
    action: 'tunnels',
    label: 'Open SSH Tunnels',
  },
  {
    name: 'Quick Setup',
    glyph: 'settings',
    title: 'Make Resources yours.',
    text: 'Review your choices. Apply and Finish saves only what you changed. Skip or close this tab to discard unsaved changes.',
    hint: '',
    action: 'settings',
    label: 'All extension settings',
  },
]

const labels: Record<SetupKey, string> = {
  'files.integrateInExplorer': 'Files location',
  interval: 'Foreground refresh',
  backgroundInterval: 'Background refresh',
  'git.autoFetch': 'Automatic fetch',
}

function choices(key: SetupKey, current: SetupValues[SetupKey]): [string | boolean | number, string][] {
  if (key === 'files.integrateInExplorer')
    return [
      [true, tr('Explorer')],
      [false, tr('Separate Activity Bar icon')],
    ]
  if (key === 'git.autoFetch')
    return [
      ['periodic', tr('Periodic')],
      ['open', tr('On open')],
      ['manual', tr('Manual')],
    ]
  const times = key === 'interval' ? [1, 2, 5] : [5, 10, 15, 30, 60]
  if (typeof current === 'number' && !times.includes(current)) times.push(current)
  return times.sort((a, b) => a - b).map((n) => [n, tr('{0} s', n)])
}

export function QuickStart() {
  const [step, setStep] = useState(0)
  const [values, setValues] = useState<SetupValues>({})
  const [draft, setDraft] = useState<SetupValues>({})
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<SetupKey[]>([])
  useMessages((message) => {
    if (message.type === 'settings' || message.type === 'applyFailed') {
      setValues(message.values)
      setDraft((prev) => Object.fromEntries(Object.entries(prev).filter(([k, v]) => v !== message.values[k])))
    }
    if (message.type === 'applyFailed') {
      setSaving(false)
      setFailed(message.failed)
    }
  })
  const page = steps[step]
  const last = step === steps.length - 1
  const go = (index: number) => {
    if (saving) return
    setStep(Math.max(0, Math.min(steps.length - 1, index)))
    window.scrollTo(0, 0)
  }
  const finish = () => {
    if (!Object.keys(draft).length) return send('close')
    setSaving(true)
    send('apply', { choices: draft })
  }
  const option = (key: SetupKey, name = labels[key]) => {
    const items = choices(key, values[key])
    return (
      <label key={key} className="qsOption">
        <span>{tr(name)}</span>
        <select
          disabled={saving || values[key] === undefined}
          name={key}
          value={String(draft[key] ?? values[key])}
          onChange={(e) => {
            const value = items.find(([v]) => String(v) === e.target.value)?.[0]
            if (value === undefined) return
            const next = { ...draft, [key]: value }
            if (value === values[key]) delete next[key]
            setDraft(next)
            setFailed(failed.filter((k) => k !== key))
          }}
        >
          {items.map(([v, label]) => (
            <option key={String(v)} value={String(v)}>
              {label}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <main
      className="qs"
      onKeyDown={(e) => {
        if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.target instanceof HTMLSelectElement) return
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
                disabled={saving}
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
            <button disabled={saving} onClick={() => send('close')}>
              {tr('Skip')}
            </button>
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
                {item.name === 'Quick Setup' ? (
                  <div className="qsSetup">
                    {setupKeys.map((key) => (
                      <React.Fragment key={key}>
                        {key !== 'backgroundInterval' && (
                          <h2>
                            {tr(key === 'interval' ? 'Monitor' : key === 'git.autoFetch' ? 'Git' : 'Files')}
                          </h2>
                        )}
                        {option(key)}
                      </React.Fragment>
                    ))}
                    {!!failed.length && (
                      <p role="alert">
                        {tr('Could not save {0}. Try again.', failed.map((k) => tr(labels[k])).join(', '))}
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    <Example name={item.name} glyph={item.glyph} active={i === step} />
                    <p>{tr(item.hint)}</p>
                    {item.option &&
                      option(
                        item.option,
                        item.option === 'interval' ? 'Refresh interval' : labels[item.option],
                      )}
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="qsActions">
            <button className="qsLink" onClick={() => send(page.action)}>
              {tr(page.label)}
              {icon('link-external')}
            </button>
            <button className="qsBack" disabled={saving || step === 0} onClick={() => go(step - 1)}>
              {tr('Back')}
            </button>
            <button
              className="primary"
              autoFocus
              disabled={saving}
              onClick={() => (last ? finish() : go(step + 1))}
            >
              {saving ? tr('Saving…') : last ? tr('Apply and Finish') : tr('Next')}
              {icon(last ? 'check' : 'arrow-right')}
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
