# Third-party notices

Resources is a personal VS Code extension. The following components retain their respective licenses and notices.

## Monaco Editor

The embedded Git diff uses [Monaco Editor](https://github.com/microsoft/monaco-editor) 0.58.0, copyright Microsoft Corporation, under the MIT license. The VSIX includes the original license in `dist/monaco-LICENSE` and dependency notices in `dist/monaco-ThirdPartyNotices.txt`.

## Argus 0.9.2

The Windows helper uses [argus-core, argus-service and the Windows runtime build support](https://github.com/Ray-lea/Argus/tree/44461ebd2980238940e4406cdfa9691e69db6ed2) by the Argus contributors under [AGPL-3.0-or-later](licenses/Argus-AGPL-3.0.txt). Resources preserves per-adapter GPU memory in the process snapshot and adds a stdio adapter. The VSIX includes the corresponding modified source, build instructions and upstream dependency notices in `dist/resources-monitor-source.tar.gz`. The helper uses an already authorized Argus sensor service when enabled. It installs no drivers or services.

## System Monitor 1.6.1

Copyright (c) 2026 lichenxi. The collection, SSH and data model modules in `src/monitor` are derived from the locally installed extension `lichenxi.sysmonitor`. Resources adapts GPU process identity handling for containers, summarizes GPU memory and utilization, falls back to df for empty capacity results, allows missing ss, and adds Linux process start ticks for verifying process actions. The [MIT license](licenses/SystemMonitor.txt) applies to those modules.

## SSH Lite 1.0.7

Copyright 2024-2026 TungTran (Hybr8). Resources reuses the compiled search command builders and declarations in `src/files/searchCommandBuilder.js` and `src/files/searchCommandBuilder.d.ts`. Remote authentication and file access use the Windows OpenSSH client. See [Apache License 2.0](licenses/Apache-2.0.txt), [copyright information](licenses/SSH-Lite.txt) and [NOTICE](licenses/SSH-Lite-NOTICE.txt).

## Runtime components

- [Microsoft Codicons](https://github.com/microsoft/vscode-codicons), by Microsoft and contributors. The Webview bundles the font and CSS supplied by @vscode/codicons under [CC BY 4.0](licenses/Codicons-CC-BY-4.0.txt) and the [code license](licenses/Codicons-Code.txt). The activity bar SVGs are specific to Resources.
- [React](licenses/react.txt), [React DOM](licenses/react-dom.txt) and [Scheduler](licenses/scheduler.txt).
- [node-pty](licenses/node-pty.txt) with its Windows x64 runtime.
- [ssh2-streams](licenses/ssh2-streams.txt), [streamsearch](licenses/streamsearch.txt), [asn1](licenses/asn1.txt), [safer-buffer](licenses/safer-buffer.txt), [bcrypt-pbkdf](licenses/bcrypt-pbkdf.txt) and [tweetnacl](licenses/tweetnacl.txt).

All license files above are bundled in the source archive and VSIX.
