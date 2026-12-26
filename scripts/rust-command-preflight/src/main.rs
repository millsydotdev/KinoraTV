//! Offline structural preflight only. Macro bodies are not expanded here.
//! Hosted desktop compilation and Clippy are still required.
use std::{collections::HashSet, io::{self, Read}};
use syn::{parse::Parser, punctuated::Punctuated, visit::Visit, Attribute, Meta, Token};

const MAX_INPUT: usize = 64 * 1024 * 1024;

fn command_meta(meta: &Meta) -> syn::Result<bool> {
    let path = meta.path();
    if path.segments.last().is_some_and(|s| s.ident == "command") {
        return Ok(true);
    }
    if path.is_ident("cfg_attr") {
        if let Meta::List(list) = meta {
            let nested = Punctuated::<Meta, Token![,]>::parse_terminated.parse2(list.tokens.clone())?;
            // First element is a predicate, never an attribute.
            for attribute in nested.iter().skip(1) {
                if command_meta(attribute)? {
                    return Ok(true);
                }
            }
        }
    }
    Ok(false)
}

fn is_command(attributes: &[Attribute]) -> syn::Result<bool> {
    for attribute in attributes {
        if command_meta(&attribute.meta)? {
            return Ok(true);
        }
    }
    Ok(false)
}

// Only these two unchanged historical command ABIs already carry an explicit
// Clippy allowance in the source. Never grandfather a new argument or function.
fn inherited_legacy(path: &str, attributes: &[Attribute], signature: &syn::Signature) -> bool {
    if path != "src-tauri/src/lib.rs" {
        return false;
    }
    let allowance = attributes.iter().any(|attribute| {
        attribute.path().is_ident("allow")
            && attribute.parse_args::<syn::Path>().is_ok_and(|p| {
                let segments: Vec<_> = p.segments.iter().map(|s| s.ident.to_string()).collect();
                p.leading_colon.is_none() && segments.len() == 2
                    && segments[0] == "clippy" && segments[1] == "too_many_arguments"
            })
    });
    if !allowance {
        return false;
    }
    let expected = match signature.ident.to_string().as_str() {
        "dvr_start_recording" => r#"async fn dvr_start_recording(
        channel_id: String,
        channel_name: String,
        channel_logo: Option<String>,
        programme_id: Option<String>,
        title: String,
        description: Option<String>,
        duration_secs: Option<u64>,
        stream_url: Option<String>,
        dvr: tauri::State<'_, dvr::DvrEngine>,
        providers: tauri::State<'_, xtream::Providers>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<dvr::Recording, ingest::IngestError> {}"#,
        "dvr_schedule_recording" => r#"fn dvr_schedule_recording(
        channel_id: String,
        channel_name: String,
        channel_logo: Option<String>,
        programme_id: Option<String>,
        title: String,
        description: Option<String>,
        start_time: i64,
        end_time: i64,
        padding_start: Option<u32>,
        padding_end: Option<u32>,
        series_rule_id: Option<String>,
        stream_url: Option<String>,
        dvr: tauri::State<'_, dvr::DvrEngine>,
        providers: tauri::State<'_, xtream::Providers>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<dvr::Recording, ingest::IngestError> {}"#,
        _ => return false,
    };
    syn::parse_str::<syn::ItemFn>(expected).is_ok_and(|previous| previous.sig == *signature)
}

struct Scanner<'a> {
    path: &'a str,
    direct_legacy_functions: Vec<&'a syn::ItemFn>,
    legacy_seen: HashSet<String>,
    errors: Vec<String>,
}

impl Scanner<'_> {
    fn check(&mut self, attributes: &[Attribute], signature: &syn::Signature, direct_legacy: bool) {
        match is_command(attributes) {
            Ok(true) if signature.inputs.len() > 7
                && direct_legacy
                && inherited_legacy(self.path, attributes, signature) =>
            {
                if self.legacy_seen.insert(signature.ident.to_string()) {
                    eprintln!("{}: inherited desktop DVR command ABI {} ({} args; existing allowance)",
                        self.path, signature.ident, signature.inputs.len());
                } else {
                    self.errors.push(format!("{} duplicates an inherited desktop command signature", signature.ident));
                }
            }
            Ok(true) if signature.inputs.len() > 7 => self.errors.push(format!(
                "{} has {} Tauri command arguments (maximum 7)",
                signature.ident,
                signature.inputs.len()
            )),
            Err(_) => self.errors.push(format!(
                "{} has an unreadable command attribute",
                signature.ident
            )),
            _ => {}
        }
    }
}

impl<'ast> Visit<'ast> for Scanner<'_> {
    fn visit_item_fn(&mut self, item: &'ast syn::ItemFn) {
        let direct_legacy = self.direct_legacy_functions.iter().any(|direct| std::ptr::eq(*direct, item));
        self.check(&item.attrs, &item.sig, direct_legacy);
        syn::visit::visit_item_fn(self, item);
    }

    fn visit_impl_item_fn(&mut self, item: &'ast syn::ImplItemFn) {
        self.check(&item.attrs, &item.sig, false);
        syn::visit::visit_impl_item_fn(self, item);
    }
}

fn check_source(path: &str, source: &str) -> Result<(), Vec<String>> {
    let file = syn::parse_file(source).map_err(|_| vec!["Rust source could not be parsed".into()])?;
    // The historical exceptions belong only to direct functions in the one
    // top-level, inline #[cfg(feature = "desktop")] mod desktop. A matching
    // function in a nested/foreign module, impl, or block is a new violation.
    let desktop_modules: Vec<_> = file.items.iter().filter_map(|item| match item {
        syn::Item::Mod(module) if module.ident == "desktop" => Some(module),
        _ => None,
    }).collect();
    let direct_legacy_functions = match desktop_modules.as_slice() {
        [module] if path == "src-tauri/src/lib.rs" => {
            let exact = syn::parse_str::<Meta>(r#"cfg(feature = "desktop")"#)
                .map_err(|_| vec!["Internal desktop scope definition is invalid".into()])?;
            if module.attrs.iter().any(|attribute| attribute.meta == exact) {
                module.content.as_ref().map(|(_, items)| items.iter().filter_map(|item| match item {
                    syn::Item::Fn(function) => Some(function),
                    _ => None,
                }).collect()).unwrap_or_default()
            } else {
                Vec::new()
            }
        }
        _ => Vec::new(),
    };
    let mut scanner = Scanner { path, direct_legacy_functions, legacy_seen: HashSet::new(), errors: Vec::new() };
    scanner.visit_file(&file);
    if scanner.errors.is_empty() {
        Ok(())
    } else {
        Err(scanner.errors)
    }
}

// Input is one or more exact index/tree path-byte pairs delimited by NUL.
// Source paths and source text are independently bounded by the JS caller.
fn check_input(input: &[u8]) -> Result<(), Vec<String>> {
    if input.is_empty() || input.len() > MAX_INPUT || input.last() != Some(&0) {
        return Err(vec!["Invalid structural preflight input".into()]);
    }
    let frames: Vec<_> = input[..input.len() - 1].split(|b| *b == 0).collect();
    if frames.len() % 2 != 0 {
        return Err(vec!["Malformed structural preflight input".into()]);
    }
    let mut errors = Vec::new();
    for pair in frames.chunks_exact(2) {
        let path = std::str::from_utf8(pair[0])
            .ok()
            .filter(|p| p.starts_with("src-tauri/") && p.ends_with(".rs") && !p.chars().any(char::is_control))
            .ok_or_else(|| vec!["Invalid Rust source path".into()])?;
        let source = std::str::from_utf8(pair[1])
            .map_err(|_| vec![format!("{path}: invalid UTF-8 Rust source")])?;
        if let Err(failures) = check_source(path, source) {
            errors.extend(failures.into_iter().map(|message| format!("{path}: {message}")));
        }
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

fn main() -> std::process::ExitCode {
    let mut input = Vec::new();
    let result = io::stdin()
        .lock()
        .take((MAX_INPUT + 1) as u64)
        .read_to_end(&mut input)
        .map_err(|_| vec!["Cannot read exact Rust preflight input".into()])
        .and_then(|_| check_input(&input));
    match result {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(errors) => {
            for error in errors {
                eprintln!("{error}");
            }
            std::process::ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn original_desktop_shapes_refuse_nine_and_eight() {
        let source = r#"
          #[cfg(feature = "desktop")]
          mod desktop {
            #[tauri::command]
            async fn save_sources(a: A,b: B,c: C,d: D,e: E,f: F,g: G,h: H,i: I) {}
            #[cfg_attr(feature = "desktop", tauri::command(rename_all = "camelCase"))]
            async fn fetch_guide(a: A,b: B,c: C,d: D,e: E,f: F,g: G,h: H) {}
          }
        "#;
        let errors = check_source("src-tauri/src/lib.rs", source).unwrap_err();
        assert_eq!(errors.len(), 2);
        assert!(errors.iter().any(|e| e.contains("save_sources has 9")));
        assert!(errors.iter().any(|e| e.contains("fetch_guide has 8")));
    }

    #[test]
    fn valid_seven_nested_generics_attributes_strings_and_comments() {
        let source = r##"
          #[tauri::command]
          async fn good<'a, X, Y>(#[allow(unused)] a: Map<X,Y>, b: &'a (X,Y),
           c: fn(X,Y)->(X,Y), d: Box<dyn Fn(X,Y)>, e: [u8; { f(1,2) }],
           f: State<'a, Foo<X,Y>>, g: Result<(X,Y), Error>) {}
          // #[tauri::command] fn phantom(a:A,b:B,c:C,d:D,e:E,f:F,g:G,h:H){}
          const RAW: &str = r#"#[tauri::command] fn fake(a,b,c,d,e,f,g,h){}"#;
          fn helper(a:A,b:B,c:C,d:D,e:E,f:F,g:G,h:H){}
        "##;
        assert!(check_source("src-tauri/src/lib.rs", source).is_ok());
    }

    #[test]
    fn only_exact_inherited_dvr_abi_is_grandfathered() {
        let source = r#"
          #[tauri::command]
          #[allow(clippy::too_many_arguments)]
          async fn dvr_start_recording(
        channel_id: String,
        channel_name: String,
        channel_logo: Option<String>,
        programme_id: Option<String>,
        title: String,
        description: Option<String>,
        duration_secs: Option<u64>,
        stream_url: Option<String>,
        dvr: tauri::State<'_, dvr::DvrEngine>,
        providers: tauri::State<'_, xtream::Providers>,
        store: tauri::State<'_, sources::Store>,
    ) -> Result<dvr::Recording, ingest::IngestError> {}
        "#;
        let desktop = |body: &str| format!(r#"#[cfg(feature = "desktop")] mod desktop {{ {body} }}"#);
        let scoped = desktop(source);
        assert!(check_source("src-tauri/src/lib.rs", &scoped).is_ok());
        assert!(check_source("src-tauri/src/lib.rs", source).is_err());
        assert!(check_source("src-tauri/src/foreign.rs", &scoped).is_err());
        assert!(check_source("src-tauri/src/lib.rs", &scoped.replace("duration_secs: Option<u64>", "duration_secs: Option<u32>")).is_err());
        assert!(check_source("src-tauri/src/lib.rs", &scoped.replace("dvr_start_recording", "new_command")).is_err());
        assert!(check_source("src-tauri/src/lib.rs", &scoped.replace("#[allow(clippy::too_many_arguments)]", "")).is_err());
        assert!(check_source("src-tauri/src/lib.rs", &scoped.replace(r#"feature = "desktop""#, r#"feature = "other""#)).is_err());

        let nested = desktop(&format!("mod foreign {{ {source} }}"));
        assert!(check_source("src-tauri/src/lib.rs", &nested).is_err());
        let nested_with_original = desktop(&format!("{source} mod foreign {{ {source} }}"));
        assert!(check_source("src-tauri/src/lib.rs", &nested_with_original).is_err());
        let block = desktop(&format!("fn outer() {{ {source} }}"));
        assert!(check_source("src-tauri/src/lib.rs", &block).is_err());
        let method = desktop(&format!("impl Foreign {{ {source} }}"));
        assert!(check_source("src-tauri/src/lib.rs", &method).is_err());
        let duplicate = desktop(&format!("{source} {source}"));
        let errors = check_source("src-tauri/src/lib.rs", &duplicate).unwrap_err();
        assert!(errors.iter().any(|error| error.contains("duplicates an inherited")));
        assert!(check_source("src-tauri/src/lib.rs", &format!("{scoped} {scoped}")).is_err());
    }

    #[test]
    fn malformed_or_non_utf8_is_not_a_pass() {
        assert!(check_source("src-tauri/src/lib.rs", "#[tauri::command] fn incomplete(").is_err());
        assert!(check_input(b"").is_err());
        assert!(check_input(b"src-tauri/src/lib.rs\0").is_err());
        assert!(check_input(b"src-tauri/src/lib.rs\0\xff\0").is_err());
        assert!(check_input(b"src-tauri/src/lib.rs\0fn main() {}\0").is_ok());
    }
}
