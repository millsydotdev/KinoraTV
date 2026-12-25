// Release builds on Windows should not open a console window alongside the app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let is_server = args
        .iter()
        .any(|arg| arg == "--server" || arg == "--headless")
        || std::env::var("KINORA_MODE")
            .map(|v| v.eq_ignore_ascii_case("server"))
            .unwrap_or(false)
        || !cfg!(feature = "desktop");

    if is_server {
        // Do not silently fall through to shared production server data from
        // an installed staging/unknown desktop bundle. A separate headless
        // staging identity is not configured.
        #[cfg(feature = "desktop")]
        if !kinora_lib::desktop_headless_allowed() {
            eprintln!("Headless server mode is unavailable for this desktop bundle. Use the isolated staging desktop app or a production server installation.");
            std::process::exit(2);
        }
        let mut port = None;
        let mut pin = None;
        let mut idx = 1;
        while idx < args.len() {
            if args[idx] == "--port" && idx + 1 < args.len() {
                port = args[idx + 1].parse::<u16>().ok();
                idx += 1;
            } else if args[idx] == "--pin" && idx + 1 < args.len() {
                pin = Some(args[idx + 1].clone());
                idx += 1;
            } else if args[idx] == "--data-dir" && idx + 1 < args.len() {
                std::env::set_var("KINORA_DATA_DIR", &args[idx + 1]);
                idx += 1;
            }
            idx += 1;
        }
        kinora_lib::run_headless_server(port, pin);
    } else {
        #[cfg(feature = "desktop")]
        kinora_lib::run();
    }
}
