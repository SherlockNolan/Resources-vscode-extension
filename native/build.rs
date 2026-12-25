// SPDX-License-Identifier: AGPL-3.0-or-later
#[path = "argus/build-support/windows-runtime.rs"]
mod windows_runtime;

fn main() {
    windows_runtime::configure();
}
