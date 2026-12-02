//! ObsidianRBX Native Win32 Guard & Telemetry DLL (`native/obsidian_guard.dll`).
//! Dynamically loaded at runtime by `ObsidianRBX.exe` and verified by `obsidian-cli doctor`.

#[no_mangle]
pub extern "C" fn obsidian_guard_abi_version() -> u32 {
    // 0xMMmmpp -> 1.3.0
    0x0001_0300
}

#[cfg(windows)]
#[no_mangle]
pub extern "C" fn obsidian_guard_system_ram_mb() -> u64 {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    unsafe {
        let mut status = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if GlobalMemoryStatusEx(&mut status).is_ok() {
            status.ullTotalPhys / (1024 * 1024)
        } else {
            0
        }
    }
}

#[cfg(windows)]
#[no_mangle]
pub extern "C" fn obsidian_guard_avail_ram_mb() -> u64 {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    unsafe {
        let mut status = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if GlobalMemoryStatusEx(&mut status).is_ok() {
            status.ullAvailPhys / (1024 * 1024)
        } else {
            0
        }
    }
}

#[cfg(windows)]
#[no_mangle]
pub extern "C" fn obsidian_guard_cpu_cores() -> u32 {
    use windows::Win32::System::SystemInformation::{GetSystemInfo, SYSTEM_INFO};
    unsafe {
        let mut info = SYSTEM_INFO::default();
        GetSystemInfo(&mut info);
        info.dwNumberOfProcessors
    }
}

#[cfg(windows)]
#[no_mangle]
pub extern "C" fn obsidian_guard_roblox_count() -> u32 {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return 0;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut count = 0u32;
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                if name.eq_ignore_ascii_case("RobloxPlayerBeta.exe") {
                    count += 1;
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
        count
    }
}

#[cfg(not(windows))]
#[no_mangle]
pub extern "C" fn obsidian_guard_system_ram_mb() -> u64 {
    0
}

#[cfg(not(windows))]
#[no_mangle]
pub extern "C" fn obsidian_guard_avail_ram_mb() -> u64 {
    0
}

#[cfg(not(windows))]
#[no_mangle]
pub extern "C" fn obsidian_guard_cpu_cores() -> u32 {
    1
}

#[cfg(not(windows))]
#[no_mangle]
pub extern "C" fn obsidian_guard_roblox_count() -> u32 {
    0
}
