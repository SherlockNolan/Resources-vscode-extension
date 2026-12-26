// SPDX-License-Identifier: AGPL-3.0-or-later
#[path = "argus/build-support/windows-runtime.rs"]
mod windows_runtime;

fn main() {
    windows_runtime::configure();

    // An SSH host may receive only the executable. Include the patched sources
    // and build inputs in that executable, independent of the VSIX.
    for entry in include_str!("source-files.txt").lines() {
        println!("cargo:rerun-if-changed={entry}");
    }
    let archive = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap())
        .join("resources-monitor-source.tar.gz");
    let status = std::process::Command::new("tar")
        .arg("-czf")
        .arg(archive)
        .args(["-T", "source-files.txt"])
        .status()
        .expect("run tar to bundle the Windows collector source");
    assert!(
        status.success(),
        "failed to bundle Windows collector source"
    );
}
