#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let mut args = std::env::args_os().skip(1);
    let count = args.len();
    if args.any(|arg| arg == "--mcp-bridge") {
        if count != 1 {
            eprintln!("Use --mcp-bridge without additional arguments.");
            std::process::exit(2);
        }
        std::process::exit(oficina_cam_lib::mcp_bridge());
    }
    oficina_cam_lib::run();
}

