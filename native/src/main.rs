// SPDX-License-Identifier: AGPL-3.0-or-later
// Windows stdio adapter for Argus v0.9.2. See native/README.md.
use argus_core::{Collector, MetaStore, ProcessBirthMs, Snapshot, actions};
use argus_service::SensorClient;
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, BufRead, Write},
    path::PathBuf,
    time::{Duration, Instant},
};
use windows::{
    Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives},
    core::PCWSTR,
};

fn sensors_enabled() -> bool {
    let Some(dir) = env::var_os("APPDATA") else {
        return false;
    };
    fs::read(PathBuf::from(dir).join("dev.argus.taskmanager/settings.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .is_some_and(|v| v["kernelSensors"] == true)
}

fn volumes() -> Vec<Value> {
    let mut result = vec![];
    let drives = unsafe { GetLogicalDrives() };
    for i in 0..26 {
        if drives & (1 << i) == 0 {
            continue;
        }
        let mount = format!("{}:\\", char::from(b'A' + i));
        let wide: Vec<u16> = mount.encode_utf16().chain([0]).collect();
        let (mut available, mut total) = (0, 0);
        // Local fixed volumes only. The null-terminated buffer outlives both calls.
        unsafe {
            let path = PCWSTR(wide.as_ptr());
            if GetDriveTypeW(path) != 3
                || GetDiskFreeSpaceExW(path, Some(&mut available), Some(&mut total), None).is_err()
            {
                continue;
            }
        }
        if total > 0 {
            result.push(json!({"mount":mount,"total":total,"free":available}));
        }
    }
    result
}

fn frame(s: &Snapshot, disks: &[Value]) -> Value {
    let sys = &s.system;
    let hw = &s.hardware;
    let sensors = hw.cpu_sensors.as_ref();
    let cards: Vec<_> = hw.gpus.iter().map(|g| json!({
        "name": g.info.name, "util": g.util, "temp":g.temperature, "rpm":g.fan_rpm, "cudaIndex":g.nvml_index,
        "watts":g.board_power, "limit":g.board_power_limit, "shared":g.shared_used,
        "sharedTotal":g.info.shared_total,"dedicated":g.dedicated_used,"total":g.info.dedicated_total,
        "integrated":g.info.intel_integrated || g.info.dedicated_total == 0
    })).collect();
    let mut rows = Vec::with_capacity(s.processes.len());
    for p in &s.processes {
        let mut usage = vec![];
        for (idx, card) in hw.gpus.iter().enumerate() {
            let Ok(luid) = card.info.id.parse::<u64>() else {
                continue;
            };
            let engine = p
                .gpu_engines
                .iter()
                .filter(|e| e.adapter() == Some(luid))
                .max_by(|a, b| a.util.total_cmp(&b.util));
            let (mut dedicated, mut shared) = (None::<u64>, None::<u64>);
            for &(id, d, m) in &p.by_adapter {
                if id != luid {
                    continue;
                }
                if let Some(v) = d {
                    dedicated = Some(dedicated.unwrap_or(0).saturating_add(v))
                }
                if let Some(v) = m {
                    shared = Some(shared.unwrap_or(0).saturating_add(v))
                }
            }
            if dedicated.unwrap_or(0) > 0
                || shared.unwrap_or(0) > 0
                || engine.is_some_and(|e| e.util > 0.)
            {
                usage.push(json!({"idx":idx,"dedicated":dedicated,"shared":shared,
                    "engine":engine.map(|e|&e.name),"util":engine.map(|e|e.util)}));
            }
        }
        let user = s
            .sessions
            .iter()
            .find(|u| u.id == p.session_id)
            .map(|u| u.user.as_ref())
            .unwrap_or("");
        rows.push(json!({
            "pid":p.pid,"ppid":p.ppid,"birth":p.create_time.0,"name":p.name,"user":user,
            "path":p.path,"cmd":p.facts.command_line,"cpu":p.cpu,"mem":p.private_ws,
            "read":p.disk_read,"write":p.disk_write,"gpu":p.gpu,"gpus":usage,
            "self":p.pid==std::process::id()
        }));
    }
    let sum = |values: Vec<u64>| (!values.is_empty()).then(|| values.into_iter().sum::<u64>());
    json!({
        "version":1,"cpu":sys.cpu,"name":hw.cpu.name,"cores":hw.cpu.cores,"threads":sys.logical_cpus,
        "mhz":hw.cpu_mhz,"temp":sensors.and_then(|c|c.history_celsius()),
        "sensorState":sensors.map(|c|c.state.as_str()).unwrap_or("disabled"),
        "watts":hw.power.package.or(hw.power.cores), "fans":sensors.map(|c|&c.board_fans),
        "total":sys.mem_total,"used":sys.mem_used,"free":sys.mem_available,"cached":sys.cached,
        "read":sum(hw.disks.iter().filter_map(|d|d.read).collect()),
        "write":sum(hw.disks.iter().filter_map(|d|d.write).collect()),
        "rx":hw.nics.iter().map(|n|n.rx).sum::<u64>(), "tx":hw.nics.iter().map(|n|n.tx).sum::<u64>(),
        "disks":disks,"gpus":cards,"processes":rows,
        "battery":hw.batteries.first().map(|b|json!({"percent":b.percent,"plugged":b.plugged_in}))
    })
}

const NOTICE: &str = "Resources Windows collector | AGPL-3.0-or-later | No warranty
Argus v0.9.2 (c) 2026 Argus contributors. Adapter and changes (c) 2026 SherlockNolan.
Free source including changes: run this executable with --source <new-archive.tar.gz>.
The VSIX also contains dist/resources-monitor-source.tar.gz with vendored dependencies.";

fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    if let Some(option) = args.next() {
        if option == "--source" {
            let dest = args.next().ok_or_else(|| {
                io::Error::new(io::ErrorKind::InvalidInput, "Specify a new .tar.gz file")
            })?;
            let mut file = fs::File::create_new(dest)?;
            return file.write_all(include_bytes!(concat!(
                env!("OUT_DIR"),
                "/resources-monitor-source.tar.gz"
            )));
        }
        if option == "--license" {
            println!("{NOTICE}\n\n{}", include_str!("../argus/LICENSE"));
        } else {
            println!(
                "{NOTICE}\n--license prints the license. Without arguments, read commands on stdin."
            );
        }
        return Ok(());
    }
    let mut output = io::stdout().lock();
    writeln!(output, "RESOURCES_READY_1")?;
    output.flush()?;
    let mut collector = Collector::for_task_manager(MetaStore::new());
    let mut sensors = None;
    let mut disks = Vec::new();
    let mut refreshed = None::<Instant>;
    let mut instances = Vec::new();
    for request in io::stdin().lock().lines() {
        let line = request?;
        let parts: Vec<_> = line.split_ascii_whitespace().collect();
        let result = match parts.as_slice() {
            ["sample", secs] => {
                let cadence = Duration::from_secs(secs.parse::<u64>().unwrap_or(1).clamp(1, 30));
                collector.set_background(cadence.as_secs() > 1);
                let mut s = collector.sample();
                if sensors_enabled() {
                    sensors
                        .get_or_insert_with(SensorClient::spawn)
                        .enrich(&mut s, true, cadence, cadence);
                } else if let Some(mut client) = sensors.take() {
                    client.disable()
                }
                if refreshed.is_none_or(|last| last.elapsed() >= Duration::from_secs(10)) {
                    disks = volumes();
                    refreshed = Some(Instant::now());
                }
                instances.clear();
                instances.extend(s.processes.iter().map(|p| (p.pid, p.create_time.0)));
                frame(&s, &disks)
            }
            ["stop", pid, birth] => {
                let pid = pid.parse::<u32>().unwrap_or_default();
                let birth = birth.parse::<i64>().unwrap_or_default();
                let ok = pid > 4
                    && pid != std::process::id()
                    && birth > 0
                    && instances.contains(&(pid, birth))
                    && actions::terminate(pid, ProcessBirthMs(birth), false).is_ok();
                json!({"stopped":ok})
            }
            _ => break,
        };
        writeln!(output, "{result}")?;
        output.flush()?;
    }
    Ok(())
}
