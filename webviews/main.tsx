import React from 'react'
import { createRoot } from 'react-dom/client'
import '@vscode/codicons/dist/codicon.css'
import './style.css'
import { FollowLog } from './followLog'
import { SearchPage } from './search'
import { ProfileManager } from './profiles'
import { Browser } from './browser'
import { Monitor } from './monitor'
import { TunnelsPage } from './tunnels'
import { QuickStart } from './quickStart'
import { Workbench } from './git/workbench'
import { Activities } from './git/parts'
import { GitReviews } from './git/review'
import { AccountsPage } from './git/accounts'
const kind = document.body.dataset.view
// Keyboard scrolling can start in a pane that isn't under the pointer.
for (const type of ['scroll', 'scrollend']) {
  document.addEventListener(
    type,
    (event) => {
      const pane = event.target === document ? document.scrollingElement : event.target
      if (pane instanceof HTMLElement) pane.toggleAttribute('data-resources-scrolling', type === 'scroll')
    },
    true,
  )
}
createRoot(document.getElementById('root')!).render(
  kind === 'followLog' ? (
    <FollowLog />
  ) : kind === 'searchPage' || kind === 'searchSidebar' ? (
    <SearchPage sidebar={kind === 'searchSidebar'} />
  ) : kind === 'profiles' ? (
    <ProfileManager />
  ) : kind === 'quickStart' ? (
    <QuickStart />
  ) : kind === 'git' ? (
    <>
      <GitReviews />
      <Workbench />
    </>
  ) : kind === 'gitActivity' ? (
    <>
      <GitReviews />
      <Activities />
    </>
  ) : kind === 'gitAccounts' ? (
    <>
      <GitReviews />
      <AccountsPage />
    </>
  ) : kind === 'files' ? (
    <Browser />
  ) : kind === 'tunnels' ? (
    <TunnelsPage />
  ) : (
    <Monitor />
  ),
)
