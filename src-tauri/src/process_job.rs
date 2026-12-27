//! Contain the suspended launcher before executing its first instruction.
use std::{
    mem::{size_of, size_of_val},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    process::Child,
    ptr::null,
};
use windows_sys::Win32::{
    Foundation::INVALID_HANDLE_VALUE,
    System::{
        Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32},
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
            TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::{OpenThread, ResumeThread, THREAD_SUSPEND_RESUME},
    },
};

fn resume(child: &Child) -> bool {
    // CREATE_SUSPENDED leaves only the primary thread. Command does not expose its handle.
    unsafe {
        let raw = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        if raw == INVALID_HANDLE_VALUE {
            return false;
        }
        let snapshot = OwnedHandle::from_raw_handle(raw);
        let mut entry = THREADENTRY32::default();
        entry.dwSize = size_of::<THREADENTRY32>() as u32;
        let mut more = Thread32First(snapshot.as_raw_handle(), &mut entry);
        while more != 0 {
            if entry.th32OwnerProcessID == child.id() {
                let thread = OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID);
                if thread.is_null() {
                    return false;
                }
                let handle = OwnedHandle::from_raw_handle(thread);
                return ResumeThread(handle.as_raw_handle()) == 1;
            }
            more = Thread32Next(snapshot.as_raw_handle(), &mut entry);
        }
    }
    false
}

pub(super) fn attach(child: &Child) -> Option<OwnedHandle> {
    // No inheritable handle. A desktop crash closes the last handle to this job.
    unsafe {
        let raw = CreateJobObjectW(null(), null());
        if raw.is_null() {
            return None;
        }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let info = std::ptr::from_ref(&limits).cast();
        if SetInformationJobObject(raw, JobObjectExtendedLimitInformation, info, size_of_val(&limits) as u32) == 0
            || AssignProcessToJobObject(raw, child.as_raw_handle()) == 0 || !resume(child) {
            return None;
        }
        Some(job)
    }
}

pub(super) fn terminate(job: &OwnedHandle) {
    unsafe { TerminateJobObject(job.as_raw_handle(), 1) };
}
