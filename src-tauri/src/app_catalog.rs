//! Les applications et les sites que l'élève peut choisir, sans rien écrire.
//!
//! Un choix s'enregistre comme un repère exact, à côté des anciens mots-clés :
//! - `winword.exe` : le programme ;
//! - `…!App` ou `Chrome._crx_…` : l'identité Windows d'une application du Store
//!   ou d'un site installé comme application ;
//! - `https://mail.google.com` : un site ouvert dans un navigateur.
//!
//! Seul l'hôte d'une adresse est gardé. L'adresse complète est lue puis oubliée.

/// Un choix proposé à l'élève.
#[derive(Clone, Debug, serde::Serialize, specta::Type)]
pub struct AppChoice {
    /// Le repère enregistré (voir plus haut).
    pub id: String,
    pub name: String,
    /// Image PNG en `data:`, si Windows en donne une.
    pub icon: Option<String>,
    /// Ouverte en ce moment.
    pub open: bool,
}

/// Les applications du poste et les sites ouverts, ouverts d'abord. Avec
/// `icons`, l'appel prend quelques secondes : l'interface affiche les noms avant.
#[tauri::command]
#[specta::specta]
pub async fn list_app_choices(icons: bool) -> Vec<AppChoice> {
    #[cfg(target_os = "windows")]
    return tauri::async_runtime::spawn_blocking(move || windows_impl::choices(icons))
        .await
        .unwrap_or_default();
    #[cfg(not(target_os = "windows"))]
    {
        let _ = icons;
        Vec::new()
    }
}

/// Ce qui distingue la fenêtre au-delà de son programme : l'identité Windows, et
/// le site d'un navigateur. Lu seulement si un repère de l'élève en a besoin.
#[derive(Default)]
pub struct Place {
    pub app_id: Option<String>,
    pub host: Option<String>,
}

impl Place {
    /// Le repère désigne-t-il exactement cet endroit ?
    pub fn is(&self, token: &str) -> bool {
        self.app_id
            .as_deref()
            .is_some_and(|id| id.eq_ignore_ascii_case(token))
            || self
                .host
                .as_deref()
                .is_some_and(|host| site_matches(token, host))
    }
}

/// Une identité Windows, plutôt qu'un programme ou un mot-clé.
pub fn is_app_id(token: &str) -> bool {
    token.contains('!') || token.contains("._crx_")
}

const SITE: &str = "https://";

/// L'hôte d'une adresse, sans `www.` : « https://www.Example.fr/a?b » → « example.fr ».
/// `None` si ce n'est pas une adresse de site.
pub fn host_of(address: &str) -> Option<String> {
    let address = address.trim();
    let rest = match address.split_once("://") {
        Some((scheme, rest)) if ["http", "https"].contains(&&*scheme.to_lowercase()) => rest,
        Some(_) => return None,
        None => address,
    };
    let host = rest.split(['/', '?', '#']).next()?;
    let host = host.rsplit('@').next()?.split(':').next()?.to_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host);
    let valid = host.contains('.')
        && !host.starts_with('.')
        && !host.ends_with('.')
        && host
            .chars()
            .all(|c| c.is_alphanumeric() || c == '.' || c == '-');
    valid.then(|| host.to_string())
}

/// Le repère désigne-t-il un site ?
pub fn is_site(token: &str) -> bool {
    token.starts_with(SITE)
}

/// Le site du repère est-il ouvert ? « google.com » couvre « mail.google.com »,
/// jamais « notgoogle.com ».
pub fn site_matches(token: &str, host: &str) -> bool {
    token.strip_prefix(SITE).is_some_and(|site| {
        !site.is_empty()
            && (host == site
                || host
                    .strip_suffix(site)
                    .is_some_and(|before| before.ends_with('.')))
    })
}

#[cfg(target_os = "windows")]
pub use windows_impl::{window_address, window_app_id};

#[cfg(target_os = "windows")]
mod windows_impl {
    use super::{host_of, is_app_id, AppChoice, SITE};
    use std::collections::HashMap;
    use std::time::Duration;
    use uiautomation::controls::ControlType;
    use uiautomation::types::TreeScope;
    use uiautomation::{UIAutomation, UIElement};
    use windows::core::{Interface, BOOL, HSTRING, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, PROPERTYKEY, SIZE};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, ReleaseDC, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS,
        HBITMAP,
    };
    use windows::Win32::Storage::EnhancedStorage::{
        PKEY_AppUserModel_ID, PKEY_Link_Arguments, PKEY_Link_TargetParsingPath,
    };
    use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
    use windows::Win32::System::Com::{
        CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::UI::Shell::PropertiesSystem::{
        IPropertyStore, SHGetPropertyStoreForWindow,
    };
    use windows::Win32::UI::Shell::{
        BHID_EnumItems, IEnumShellItems, IShellItem, IShellItem2, IShellItemImageFactory,
        SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY, SIIGBF_ICONONLY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible,
    };

    /// COM pour la durée d'un appel, sur le fil de travail.
    struct Com;
    impl Com {
        fn new() -> Option<Self> {
            // SAFETY: équilibré par `drop` quand l'appel réussit.
            unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }
                .is_ok()
                .then_some(Self)
        }
    }
    impl Drop for Com {
        fn drop(&mut self) {
            // SAFETY: voir `new`.
            unsafe { CoUninitialize() }
        }
    }

    /// Copie puis libère une chaîne rendue par le Shell.
    fn take(text: windows::core::Result<PWSTR>) -> Option<String> {
        let text = text.ok()?;
        // SAFETY: chaîne terminée par zéro, allouée par COM et libérée une fois.
        let copy = unsafe { text.to_string() }.ok();
        unsafe { CoTaskMemFree(Some(text.0 as _)) };
        copy.filter(|copy| !copy.is_empty())
    }

    /// Le repère d'une application du menu Démarrer, ou `None` si ce n'est pas un
    /// programme (aide, page web, dossier, désinstallation).
    fn token(aumid: Option<String>, target: Option<String>, arguments: &str) -> Option<String> {
        if aumid.as_deref() == Some("Microsoft.Windows.Explorer") {
            return Some("explorer.exe".to_string());
        }
        match target {
            // Un site installé : le programme est le navigateur, l'identité est à lui.
            Some(_) if arguments.contains("--app-id=") => aumid,
            Some(path) => {
                let exe = path.rsplit(['\\', '/']).next()?.to_lowercase();
                // Un raccourci vers un dossier passe par l'Explorateur.
                let folder = exe == "explorer.exe" && !arguments.is_empty();
                (exe.ends_with(".exe") && !exe.contains("unins") && !folder).then_some(exe)
            }
            None => aumid.filter(|id| is_app_id(id)),
        }
    }

    /// Toutes les applications du menu Démarrer, Store et sites installés compris.
    /// Les images prennent plusieurs secondes : la liste peut venir sans elles.
    fn installed(icons: bool) -> Vec<AppChoice> {
        let Some(_com) = Com::new() else {
            return Vec::new();
        };
        let mut apps: Vec<AppChoice> = Vec::new();
        // Le rang de chaque repère, et si son raccourci lançait le programme nu.
        let mut seen: HashMap<String, (usize, bool)> = HashMap::new();
        // SAFETY: objets COM comptés par le crate `windows`, sur ce seul fil.
        unsafe {
            let Ok(items) = SHCreateItemFromParsingName::<_, _, IShellItem>(
                &HSTRING::from("shell:AppsFolder"),
                None,
            )
            .and_then(|folder| folder.BindToHandler::<_, IEnumShellItems>(None, &BHID_EnumItems)) else {
                return apps;
            };
            loop {
                let mut next = [None];
                if items.Next(&mut next, None).is_err() {
                    break;
                }
                let [Some(item)] = next else { break };
                let Ok(item) = item.cast::<IShellItem2>() else {
                    continue;
                };
                let text = |key: &PROPERTYKEY| take(item.GetString(key));
                let arguments = text(&PKEY_Link_Arguments).unwrap_or_default();
                let Some(id) = token(
                    text(&PKEY_AppUserModel_ID),
                    text(&PKEY_Link_TargetParsingPath),
                    &arguments,
                ) else {
                    continue;
                };
                let Some(name) = take(item.GetDisplayName(SIGDN_NORMALDISPLAY)) else {
                    continue;
                };
                // « Invite pour Visual Studio » et « Invite de commandes » sont le
                // même programme : le raccourci sans argument donne le vrai nom.
                let plain = arguments.is_empty();
                let known = seen.get(&id).copied();
                if known.is_some_and(|(_, was_plain)| was_plain || !plain) {
                    continue;
                }
                let app = AppChoice {
                    icon: icons.then(|| icon(&item)).flatten(),
                    id: id.clone(),
                    name,
                    open: false,
                };
                let rank = known.map_or(apps.len(), |(rank, _)| rank);
                match apps.get_mut(rank) {
                    Some(slot) => *slot = app,
                    None => apps.push(app),
                }
                seen.insert(id, (rank, plain));
            }
        }
        apps
    }

    const ICON: i32 = 32;

    fn icon(item: &IShellItem2) -> Option<String> {
        let factory = item.cast::<IShellItemImageFactory>().ok()?;
        // SAFETY: l'image rendue est à nous, et libérée après la copie.
        let bitmap =
            unsafe { factory.GetImage(SIZE { cx: ICON, cy: ICON }, SIIGBF_ICONONLY) }.ok()?;
        let png = bitmap_to_png(bitmap);
        let _ = unsafe { DeleteObject(bitmap.into()) };
        use base64::Engine;
        let data = base64::engine::general_purpose::STANDARD.encode(png?);
        Some(format!("data:image/png;base64,{data}"))
    }

    fn bitmap_to_png(bitmap: HBITMAP) -> Option<Vec<u8>> {
        let mut pixels = vec![0u8; (ICON * ICON * 4) as usize];
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: ICON,
                biHeight: -ICON, // de haut en bas
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        // SAFETY: le tampon a la taille décrite par `info`.
        let lines = unsafe {
            let screen = GetDC(None);
            let lines = GetDIBits(
                screen,
                bitmap,
                0,
                ICON as u32,
                Some(pixels.as_mut_ptr().cast()),
                &mut info,
                DIB_RGB_COLORS,
            );
            ReleaseDC(None, screen);
            lines
        };
        if lines != ICON {
            return None;
        }
        // Windows rend du BVRA dont la couleur est déjà multipliée par l'alpha.
        for pixel in pixels.chunks_exact_mut(4) {
            pixel.swap(0, 2);
            let alpha = pixel[3] as u32;
            if alpha > 0 {
                for channel in &mut pixel[..3] {
                    *channel = (*channel as u32 * 255 / alpha).min(255) as u8;
                }
            }
        }
        let mut png = Vec::new();
        let mut encoder = png::Encoder::new(&mut png, ICON as u32, ICON as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .ok()?
            .write_image_data(&pixels)
            .ok()?;
        Some(png)
    }

    /// Ce que l'élève peut choisir : ce qui est ouvert d'abord, puis le reste.
    pub(super) fn choices(icons: bool) -> Vec<AppChoice> {
        let mut choices = installed(icons);
        for (hwnd, pid) in open_windows() {
            let process = crate::auto_style::process_name(pid);
            let id = window_app_id(hwnd, pid).unwrap_or_else(|| process.clone());
            if let Some(known) = choices.iter_mut().find(|choice| choice.id == id) {
                known.open = true;
            } else if let Some(name) = process
                .strip_suffix(".exe")
                .filter(|_| id == process && !WINDOWS_ITSELF.contains(&&*process))
            {
                // Un programme sans raccourci (portable) : son nom de fichier.
                choices.push(AppChoice {
                    name: name.to_string(),
                    id,
                    icon: None,
                    open: true,
                });
            }
            if !crate::auto_style::is_browser(&process) {
                continue;
            }
            if let Some(host) = window_address(hwnd).and_then(|address| host_of(&address)) {
                let id = format!("{SITE}{host}");
                if !choices.iter().any(|choice| choice.id == id) {
                    choices.push(AppChoice {
                        id,
                        name: host,
                        icon: None,
                        open: true,
                    });
                }
            }
        }
        choices.sort_by_key(|choice| (!choice.open, choice.name.to_lowercase()));
        choices
    }

    /// Des fenêtres de Windows que l'élève ne voit pas comme des applications.
    const WINDOWS_ITSELF: &[&str] = &[
        "applicationframehost.exe",
        "shellexperiencehost.exe",
        "shellhost.exe",
        "startmenuexperiencehost.exe",
        "searchhost.exe",
        "textinputhost.exe",
    ];

    /// Les fenêtres à l'écran, sauf celles de Nova. Leur titre n'est pas lu.
    fn open_windows() -> Vec<(isize, u32)> {
        unsafe extern "system" fn collect(hwnd: HWND, found: LPARAM) -> BOOL {
            let found = &mut *(found.0 as *mut Vec<(isize, u32)>);
            // Une application du Store endormie reste « visible » mais masquée.
            let mut cloaked = 0u32;
            let _ = DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                std::ptr::from_mut(&mut cloaked).cast(),
                std::mem::size_of::<u32>() as u32,
            );
            if cloaked == 0 && IsWindowVisible(hwnd).as_bool() && GetWindowTextLengthW(hwnd) > 0 {
                let mut pid = 0;
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                if pid != std::process::id() {
                    found.push((hwnd.0 as isize, pid));
                }
            }
            BOOL(1)
        }
        let mut found = Vec::new();
        // SAFETY: `found` vit pendant l'énumération, qui est synchrone.
        let _ = unsafe {
            EnumWindows(
                Some(collect),
                LPARAM(std::ptr::from_mut(&mut found) as isize),
            )
        };
        found
    }

    /// L'identité Windows de l'application (Store, ou site installé).
    pub fn window_app_id(hwnd: isize, pid: u32) -> Option<String> {
        // SAFETY: lecture seule ; chaque ressource est libérée sur place.
        unsafe {
            // La fenêtre d'abord : un site installé partage le programme du
            // navigateur, et une application du Store celui de son cadre.
            let store = SHGetPropertyStoreForWindow::<IPropertyStore>(HWND(hwnd as _));
            if let Ok(value) = store.and_then(|store| store.GetValue(&PKEY_AppUserModel_ID)) {
                let id = value.to_string();
                if is_app_id(&id) {
                    return Some(id);
                }
            }
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buffer = [0u16; 256];
            let mut length = buffer.len() as u32;
            let read =
                GetApplicationUserModelId(process, &mut length, Some(PWSTR(buffer.as_mut_ptr())));
            let _ = CloseHandle(process);
            read.is_ok()
                .then(|| String::from_utf16_lossy(&buffer[..length.saturating_sub(1) as usize]))
        }
    }

    /// L'adresse affichée par une fenêtre de navigateur. `None` : illisible.
    ///
    /// Lue dans la barre d'adresse ou sur le document, jamais dans le texte de la
    /// page. Sur un fil à part : un navigateur bloqué ne retarde pas la dictée.
    pub fn window_address(hwnd: isize) -> Option<String> {
        let (send, receive) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = send.send(address_bar(hwnd));
        });
        receive.recv_timeout(Duration::from_millis(500)).ok()?
    }

    fn address_bar(hwnd: isize) -> Option<String> {
        let automation = UIAutomation::new().ok()?;
        let all = automation.create_true_condition().ok()?;
        let mut level: Vec<UIElement> = vec![automation.element_from_handle(hwnd.into()).ok()?];
        // En largeur : la barre d'adresse est près de la racine.
        for _ in 0..12 {
            let mut below = Vec::new();
            for parent in level {
                for child in parent
                    .find_all(TreeScope::Children, &all)
                    .unwrap_or_default()
                {
                    // Le document porte l'adresse de la page ; il n'est pas parcouru.
                    if !matches!(
                        child.get_control_type(),
                        Ok(ControlType::Document | ControlType::Edit)
                    ) {
                        below.push(child);
                        continue;
                    }
                    let value = child
                        .get_pattern::<uiautomation::patterns::UIValuePattern>()
                        .and_then(|pattern| pattern.get_value());
                    // « : » : un fichier ou une page du navigateur, lisible mais sans site.
                    if let Ok(value) = value {
                        if host_of(&value).is_some() || value.contains(':') {
                            return Some(value);
                        }
                    }
                }
            }
            level = below;
        }
        None
    }

    #[cfg(test)]
    mod tests {
        use super::token;

        #[test]
        fn a_start_menu_entry_gives_an_exact_marker() {
            let some = |s: &str| Some(s.to_string());
            assert_eq!(
                token(some("x"), some(r"C:\Office\WINWORD.EXE"), ""),
                some("winword.exe")
            );
            assert_eq!(
                token(
                    some("Chrome._crx_abc"),
                    some(r"C:\chrome_proxy.exe"),
                    "--app-id=abc"
                ),
                some("Chrome._crx_abc")
            );
            assert_eq!(
                token(some("Pub.App_x!App"), None, ""),
                some("Pub.App_x!App")
            );
            assert_eq!(
                token(some("Microsoft.Windows.Explorer"), some("::{52205FD8}"), ""),
                some("explorer.exe")
            );
            assert_eq!(
                token(some("x"), some(r"C:\Windows\explorer.exe"), r"C:\Kits"),
                None
            );
            assert_eq!(token(some("x"), some(r"C:\help.htm"), ""), None);
            assert_eq!(token(some("x"), some(r"C:\unins000.exe"), ""), None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pasted_address_keeps_only_its_host() {
        for (address, host) in [
            ("https://www.Example.fr/a?b=c#d", Some("example.fr")),
            ("mail.google.com/mail/u/0", Some("mail.google.com")),
            ("http://user:pw@school.edu:8080/", Some("school.edu")),
            ("file:///C:/notes.txt", None),
            ("chrome://settings", None),
            ("ma banque", None),
            ("banque", None),
        ] {
            assert_eq!(host_of(address).as_deref(), host, "{address}");
        }
    }

    #[test]
    fn a_site_covers_its_subdomains_and_nothing_else() {
        assert!(site_matches("https://google.com", "mail.google.com"));
        assert!(site_matches("https://google.com", "google.com"));
        assert!(!site_matches("https://google.com", "notgoogle.com"));
        assert!(!site_matches("https://mail.google.com", "google.com"));
        assert!(!site_matches("google.com", "google.com"));
    }
}
