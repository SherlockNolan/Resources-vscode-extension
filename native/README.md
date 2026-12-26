# Resources Windows collector

Copyright © 2026 Argus contributors. Resources adapter and modifications © 2026 SherlockNolan.

The collector, its sources under `native/`, patches, and build scripts are distributed under **GNU AGPL version 3 or later**. You may run, study, modify, and redistribute the collector under that license, including for commercial purposes. It comes without warranty. The Resources extension's commercial terms and No Claude exclusion do not apply here. Dependencies keep their own terms.

Read the complete license in `argus/LICENSE` in either source archive or `licenses/Argus-AGPL-3.0.txt` in the extension. The upstream notices are in `argus/THIRD-PARTY-NOTICES.txt`. The full archive contains each vendored crate's notices and metadata under `vendor/`.

## Get the source

- Every collector binary, including the copy cached on a Windows SSH host, can export its build sources for free. From a writable directory run `resources-monitor.exe --source collector.tar.gz` with a new output filename. Use the actual executable path for a cached copy. Run `resources-monitor.exe --license` for the license text.
- The VSIX contains the full archive at `dist/resources-monitor-source.tar.gz`. It adds the locked Cargo dependencies and a `BINARY.sha256` file identifying the accompanying executable. This archive supports an offline build.

## Build without VS Code

Use Windows x64, Rust 1.100.0 MSVC, Visual C++ Build Tools, the Windows SDK, and tar. Extract one archive into an empty directory and open PowerShell there. The archives already contain the patched Argus sources.

For the full VSIX archive, run

```powershell
cargo +1.100.0 --config .cargo/vendor.toml build --locked --offline --release
```

For the archive exported by the executable, Cargo obtains the registry sources specified by `Cargo.lock` from the local cache or crates.io. Run

```powershell
cargo +1.100.0 build --locked --release
```

The output is `target/release/resources-monitor.exe`. It runs as a standalone console program. You can use a rebuilt executable in your own installation by replacing the collector in the extension's `dist` directory while the collector is stopped. Keep its source with it when redistributing it.

## Standard input and output

Run the executable without arguments. It writes `RESOURCES_READY_1` and then reads one command per line. Each valid command produces one JSON line. Closing standard input ends the process. For example, to read a single snapshot from PowerShell, run

```powershell
'sample 1' | .\target\release\resources-monitor.exe
```

- `sample <seconds>` returns system, volume, hardware, GPU, and process measurements. The cadence hint is clamped to 1 through 30 seconds. A client determines when to send the next request. Snapshots can contain sensitive process arguments.
- `stop <pid> <birth>` requests termination of a process identified by its PID and creation time from the most recent sample. The collector checks identity and permissions and returns a boolean in `stopped`. Only send this command after confirming the intended process.

## Source and modifications

The upstream revision is [Argus v0.9.2](https://github.com/Ray-lea/Argus/tree/44461ebd2980238940e4406cdfa9691e69db6ed2). The project uses its collection and process APIs, the sensor client from `argus-service`, Windows build support, and required app metadata, icon, and translations. The optional sensor client uses an already authorized service if the current user enabled Argus kernel sensors. This program installs no driver or service.

Changes by SherlockNolan on 2026-12-25 are recorded in `argus.patch` and `prepare.mjs`. The preparation script narrows the extracted workspace to two crates. The patch retains per-adapter GPU memory in process snapshots and maps devices to their NVML indices. On 2026-12-26, the adapter gained the license and source export options and the build gained an offline dependency bundle. The upstream checkout remains unchanged.

To prepare a fresh build from the extension repository, run `pnpm run build` on Windows. Set `ARGUS_SOURCE` to a Git checkout containing the pinned commit or use the sibling Argus checkout. Otherwise the script fetches the upstream tag. To reuse a build, set `RESOURCES_NATIVE_DIR` to the folder containing the matching executable and full source archive.
