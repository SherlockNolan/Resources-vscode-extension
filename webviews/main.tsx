import React from 'react'
import { createRoot } from 'react-dom/client'
import '@vscode/codicons/dist/codicon.css'
import './style.css'
import { Browser } from './browser'
import { Monitor } from './monitor'
import { TunnelsPage } from './tunnels'
import { QuickStart } from './quickStart'
import { Workbench } from './git/workbench'
import { Activities } from './git/parts'
import { AccountsPage } from './git/accounts'
const kind = document.body.dataset.view
createRoot(document.getElementById('root')!).render(
  kind === 'quickStart' ? (
    <QuickStart />
  ) : kind === 'git' ? (
    <Workbench />
  ) : kind === 'gitActivity' ? (
    <Activities />
  ) : kind === 'gitAccounts' ? (
    <AccountsPage />
  ) : kind === 'files' ? (
    <Browser />
  ) : kind === 'tunnels' ? (
    <TunnelsPage />
  ) : (
    <Monitor />
  ),
)
