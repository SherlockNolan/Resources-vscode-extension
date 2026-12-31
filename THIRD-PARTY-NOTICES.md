# Third-party notices and source inventory

Resources distributes several independently licensed components. The noncommercial and No Claude restrictions in the Resources license cover only original Resources material. They do not restrict the components below, including when those components are supplied inside a compiled bundle. Keep the relevant licenses and notices with any redistribution.

## Directly reused code

| Origin | Location in Resources | Terms |
| --- | --- | --- |
| [Argus v0.9.2](https://github.com/Ray-lea/Argus/tree/44461ebd2980238940e4406cdfa9691e69db6ed2) | `native/`, generated `native/argus/`, and the standalone Windows collector | [AGPL-3.0-or-later](licenses/Argus-AGPL-3.0.txt) with separately licensed dependencies |
| [System Monitor 1.6.1](https://github.com/lcx-0504/sysmonitor) | All modules and shell scripts in `src/monitor/`, including local adaptations | [MIT](licenses/SystemMonitor.txt) |
| [SSH Lite 1.0.7](https://github.com/trantung95/SSHLite) | `src/files/searchCommandBuilder.js` and `src/files/searchCommandBuilder.d.ts` | [Apache-2.0](licenses/Apache-2.0.txt) and [upstream NOTICE](licenses/SSH-Lite-NOTICE.txt) |

### Argus and the Windows collector

Copyright © 2026 Argus contributors. Adapter and modifications © 2026 SherlockNolan. The collector is distributed without warranty.

The Rust program `resources-monitor.exe` uses the following parts of Argus at commit `44461ebd2980238940e4406cdfa9691e69db6ed2`. The VS Code extension starts the program as a separate process and exchanges line-oriented commands and JSON over standard input and output.

- `argus-core` provides system, hardware, GPU, and process data and process actions.
- `argus-service` supplies the optional sensor client. The collector can query a previously authorized service. Resources installs no Argus service or kernel driver.
- The build uses `build-support/windows-runtime.rs`, `build-support/app-resource.rs`, the required application metadata and icon, and native translations.

On 2026-12-25, the adapter added a standard I/O interface and the preparation script narrowed the extracted workspace to the two crates above. The changes in `native/argus.patch` affect seven files under `crates/argus-core/src/`.

- `collector.rs`, `gpu_process.rs`, `process/model.rs`, and `process/rates.rs` preserve per-adapter memory usage in process samples.
- `hardware/gpu.rs`, `hardware/nvml.rs`, and `hardware/nvml/details.rs` carry PCI device matches through to NVML indices for CUDA selection.

On 2026-12-26 the adapter gained source and license export and the build gained a dependency bundle. The complete collector, including these changes, remains available under GNU AGPL v3 or any later version. No paid Resources agreement is required to exercise those rights.

**Free corresponding source.** The VSIX includes `dist/resources-monitor-source.tar.gz` alongside the executable. It contains the modified sources, patch, manifests, lockfile, scripts, build instructions, license, notices, and a vendored dependency tree for offline builds. See `argus/THIRD-PARTY-NOTICES.txt` inside the archive for upstream notices and `vendor/` for individual Rust packages and their own terms. The upstream inventory covers the wider Argus application.

A standalone or SSH-cached executable can also export its patched sources and lockfile with `--source collector.tar.gz`. Run `--license` for the complete AGPL text. The archive's `README.md` documents the build and protocol. Distributors of modified versions must follow the AGPL, including the source offer for users interacting remotely over a network where section 13 applies.

### System Monitor

Copyright (c) 2026 lichenxi. Imported from `lichenxi.sysmonitor` 1.6.1. Resources uses its collector, SSH, scheduling, parsing, and presentation model modules. Local changes under `src/monitor/` retain the MIT terms.

| Modified paths | Purpose |
| --- | --- |
| `accelerators/nvidia-provider.js`, `collectors/process-collector.js`, `collectors/process-snapshot.sh`, `domain/linux-parsers.js` | Process identity, PID visibility in containers, and GPU reporting |
| `collectors/disk-topology-collector.js` | Capacity reporting when mount data lacks sizes |
| `collectors/ssh-traffic-collector.js` | Preserve other metrics when the host lacks `ss` |
| `services/monitor-view-model.js` | Aggregate GPU utilization and memory reporting |

The VSIX includes the bundled modules as well as `dist/dispatcher.sh` and `dist/process-snapshot.sh`.

### SSH Lite

Copyright 2024-2026 TungTran (Hybr8). The two search command builder files are unmodified copies of the compiled implementation and type declarations under `out/connection/` in `hybr8.ssh-lite` 1.0.7. See the [original copyright and license file](licenses/SSH-Lite.txt). Resources uses the system OpenSSH client for authentication and transport.

## Bundled libraries and assets

- [Visual Studio Code](https://github.com/microsoft/vscode/tree/661626d0e72f97806550790a98fb87116c9db825), copyright Microsoft Corporation. Explorer rename selection and inline editing behavior adapted in `webviews/vendor/vscode/inlineEdit.ts` under the [MIT License](licenses/VSCode-MIT.txt).
- [jsonc-parser](https://github.com/microsoft/node-jsonc-parser) 3.3.1, copyright Microsoft Corporation, reads installed file icon themes under the [MIT License](licenses/jsonc-parser.txt).
- [Monaco Editor](https://github.com/microsoft/monaco-editor) 0.58.0, copyright Microsoft Corporation, provides the embedded Git diff and virtualized Explorer tree. Its MIT license and dependency notices are packaged as `dist/monaco-LICENSE` and `dist/monaco-ThirdPartyNotices.txt`.
- [VS Code Codicons](https://github.com/microsoft/vscode-codicons), by Microsoft and contributors, provides the webview font and CSS. The [icons use CC BY 4.0](licenses/Codicons-CC-BY-4.0.txt) and the [code uses MIT](licenses/Codicons-Code.txt). Resources bundles the font and styles for local use.
- [React](licenses/react.txt), [React DOM](licenses/react-dom.txt), and [Scheduler](licenses/scheduler.txt) render the webviews.
- [node-pty](licenses/node-pty.txt) supplies the terminal runtime and bundled Windows binaries.
- SFTP uses [ssh2-streams](licenses/ssh2-streams.txt), [streamsearch](licenses/streamsearch.txt), [asn1](licenses/asn1.txt), [safer-buffer](licenses/safer-buffer.txt), [bcrypt-pbkdf](licenses/bcrypt-pbkdf.txt), and [tweetnacl](licenses/tweetnacl.txt).
- Matching Explorer exclusions uses [minimatch](licenses/minimatch.txt), [brace-expansion](licenses/brace-expansion.txt), and [balanced-match](licenses/balanced-match.txt).

## References

[Fork](https://git-fork.com/) and [Files](https://github.com/files-community/Files) inspired the Git and file browser interfaces. The public and commercial documents follow the organizational example of [FinsSim](https://github.com/IWIN-FINS/FinsSim). The Anthropic exclusion draws on the scope of [MIT + NO CLAUDE v1.0](https://github.com/the-shop/mitnc/blob/v1.0/LICENSE). The original Resources material uses its own terms.
