//! Bulle de sélection : l'élève sélectionne un texte n'importe où, une bulle
//! apparaît à côté, et un clic l'explique, le lit ou l'envoie vers une
//! application (demande de Sash, 24/10).
//!
//! # Quand la bulle apparaît
//!
//! Après un glisser de la souris, un double ou triple clic, Ctrl + A, ou une
//! sélection au clavier (Maj + flèches, relâchée), **seulement si Windows
//! confirme une sélection** par l'accessibilité (`auto_style::read_selection`).
//! Un glisser de fenêtre, de fichier ou de barre de défilement n'a pas de
//! sélection : rien n'apparaît. Le presse-papiers n'est jamais touché.
//!
//! # Quand elle disparaît
//!
//! Au premier clic ailleurs, à la molette ou à la frappe, tant qu'elle ne
//! montre que ses actions. Une réponse affichée reste quand l'élève fait
//! défiler son cours ou écrit, jusqu'à un clic ailleurs, Échap, sa croix ou une
//! nouvelle sélection.
//!
//! La fenêtre ne prend jamais le focus : la sélection reste active dans
//! l'application de l'élève, et « Remplacer » peut y coller.

use tauri::AppHandle;

use crate::nova_commands::{CommandError, TargetWindow};

/// Les sélections faites au clavier, lues dans le crochet clavier (bugs 0.6 et
/// 0.8, 26/10) : Ctrl + A, et Maj + une touche de déplacement, au relâchement
/// de Maj. Sans état système : de simples booléens, testables partout.
#[derive(Default)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
struct KeyTracker {
    ctrl: bool,
    shift: bool,
    /// Une touche de déplacement a été pressée pendant que Maj était tenue.
    extended: bool,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
impl KeyTracker {
    /// Une touche pressée. `true` quand c'est Ctrl + A.
    fn press(&mut self, ctrl: bool, shift: bool, letter_a: bool, navigation: bool) -> bool {
        if ctrl {
            self.ctrl = true;
        }
        if shift {
            self.shift = true;
        }
        if self.shift && navigation {
            self.extended = true;
        }
        self.ctrl && letter_a
    }

    /// Une touche relâchée. `true` quand Maj se relâche après avoir étendu une sélection.
    fn release(&mut self, ctrl: bool, shift: bool) -> bool {
        if ctrl {
            self.ctrl = false;
        }
        if shift {
            self.shift = false;
            return std::mem::take(&mut self.extended);
        }
        false
    }
}

/// Ce que la bulle ne doit pas couvrir : une ligne de la sélection, ou à
/// défaut le pointeur. En pixels physiques.
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
struct Anchor {
    x: i32,
    top: i32,
    bottom: i32,
    /// La sélection continue plus bas : la bulle va au-dessus.
    above: bool,
}

/// Au-delà, le rectangle annoncé par l'application n'est pas là où l'élève a
/// lâché la souris (échelle d'écran mal gérée) : on se fie au pointeur.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const MAX_LINE_DISTANCE: f64 = 80.0;

/// Où ancrer la bulle : à la souris, la ligne où le geste s'est terminé ; au
/// clavier, la dernière ligne sélectionnée, où que soit le pointeur.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn anchor_for(lines: &[[f64; 4]], x: i32, y: i32, keyboard: bool) -> Anchor {
    let pointer = Anchor {
        x,
        top: y - 12,
        bottom: y + 12,
        above: false,
    };
    let distance = |l: &[f64; 4]| (l[1] - y as f64).max(y as f64 - (l[1] + l[3])).max(0.0);
    let lines = || {
        lines
            .iter()
            .filter(|l| l.iter().all(|v| v.is_finite()) && l[2] > 0.0 && l[3] > 0.0)
    };
    let bottom = |l: &[f64; 4]| l[1] + l[3];
    let line = if keyboard {
        lines().max_by(|a, b| bottom(a).total_cmp(&bottom(b)))
    } else {
        lines()
            .min_by(|a, b| distance(a).total_cmp(&distance(b)))
            .filter(|l| distance(l) <= MAX_LINE_DISTANCE)
    };
    let Some(line) = line else {
        return pointer;
    };
    Anchor {
        x: if keyboard { line[0] as i32 } else { x },
        top: line[1] as i32,
        bottom: bottom(line) as i32,
        above: lines().any(|l| l[1] >= bottom(line) - 1.0),
    }
}

/// Le coin haut gauche de la bulle : contre l'ancre, du côté libre, toujours
/// dans `area` (gauche, haut, droite, bas : l'écran sans la barre des tâches).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn place(
    anchor: Anchor,
    (w, h): (i32, i32),
    (left, top, right, bottom): (i32, i32, i32, i32),
    scale: f64,
) -> (i32, i32) {
    let x = (anchor.x - (16.0 * scale) as i32).min(right - w).max(left);
    let below = anchor.bottom;
    let above = anchor.top - h;
    let y = if (anchor.above && above >= top) || below + h > bottom {
        above
    } else {
        below
    };
    (x, y.min(bottom - h).max(top))
}

#[cfg(target_os = "windows")]
mod platform {
    use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
    use std::sync::{mpsc, Mutex};
    use std::time::{Duration, Instant};

    use log::{debug, warn};
    use rdev::{Button, EventType, Key};
    use serde::Serialize;
    use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder};

    use super::{anchor_for, place, Anchor};
    use crate::auto_style::ReadSelection;
    use crate::nova_commands::TargetWindow;

    const LABEL: &str = "selection_bubble";
    const SHOW_EVENT: &str = "selection-bubble-show";
    const HIDE_EVENT: &str = "selection-bubble-hide";
    /// Au-delà, la sélection est un document entier, pas un passage à expliquer.
    const MAX_CHARS: usize = 20_000;
    /// Le temps laissé à une application pour donner sa sélection.
    const PATIENCE: Duration = Duration::from_secs(6);

    #[derive(Clone, Serialize)]
    struct ShowPayload {
        text: String,
        editable: bool,
        target: TargetWindow,
    }

    /// La ligne sélectionnée contre laquelle la bulle se place.
    static ANCHOR: Mutex<Anchor> = Mutex::new(Anchor {
        x: 0,
        top: 0,
        bottom: 0,
        above: false,
    });
    /// Une réponse est affichée : la molette et la frappe ne la ferment pas.
    static PINNED: AtomicBool = AtomicBool::new(false);
    static VISIBLE: AtomicBool = AtomicBool::new(false);
    /// Le dernier texte montré : un clic qui le laisse sélectionné ne le remontre pas.
    static LAST_TEXT: Mutex<String> = Mutex::new(String::new());
    /// Le processus d'où vient la sélection affichée.
    static TARGET_PID: AtomicU32 = AtomicU32::new(0);
    /// Sa fenêtre. Une consigne dictée dans la bulle change la cible du collage
    /// (`input`) : la bulle garde la sienne pour y revenir.
    static TARGET_WINDOW: AtomicIsize = AtomicIsize::new(0);
    /// L'élève écrit une consigne : la bulle a le clavier.
    static FOCUSED: AtomicBool = AtomicBool::new(false);

    enum Signal {
        Press(i32, i32),
        /// `deliberate` : un vrai geste de sélection (double-clic, ou glisser
        /// de 20 px), pas un clic qui a un peu bougé.
        Selected {
            x: i32,
            y: i32,
            deliberate: bool,
            /// Ctrl + A ou Maj + flèches : la souris peut être loin du texte.
            keyboard: bool,
        },
        Key {
            escape: bool,
        },
        Wheel,
    }

    pub fn start(app: &AppHandle) {
        // Bulle éteinte : pas de fenêtre, ≈ 40 Mo de WebView économisés (point 0.2).
        set_window(
            app,
            crate::settings::get_settings(app).selection_bubble_enabled,
        );
        let (tx, rx) = mpsc::channel::<Signal>();
        let worker_app = app.clone();
        std::thread::spawn(move || worker(worker_app, rx));
        std::thread::spawn(move || {
            // Le crochet souris de Windows : ce rappel doit rester instantané,
            // tout le travail part vers `worker`.
            let mut pos = (0.0_f64, 0.0_f64);
            let mut press = (0.0_f64, 0.0_f64);
            let mut last_press: Option<((f64, f64), Instant)> = None;
            let mut double = false;
            let mut keys = super::KeyTracker::default();
            let near = |a: (f64, f64), b: (f64, f64), d: f64| {
                (a.0 - b.0).abs() <= d && (a.1 - b.1).abs() <= d
            };
            let result = rdev::listen(move |event| {
                let signal = match event.event_type {
                    EventType::MouseMove { x, y } => {
                        pos = (x, y);
                        None
                    }
                    EventType::ButtonPress(Button::Left) => {
                        let now = Instant::now();
                        double = last_press.is_some_and(|(at, when)| {
                            now.duration_since(when) < Duration::from_millis(500)
                                && near(at, pos, 4.0)
                        });
                        last_press = Some((pos, now));
                        press = pos;
                        Some(Signal::Press(pos.0 as i32, pos.1 as i32))
                    }
                    EventType::ButtonRelease(Button::Left) => (double || !near(press, pos, 6.0))
                        .then(|| Signal::Selected {
                            x: pos.0 as i32,
                            y: pos.1 as i32,
                            deliberate: double || !near(press, pos, 20.0),
                            keyboard: false,
                        }),
                    EventType::KeyPress(key) => {
                        let ctrl_a = keys.press(
                            matches!(key, Key::ControlLeft | Key::ControlRight),
                            matches!(key, Key::ShiftLeft | Key::ShiftRight),
                            key == Key::KeyA,
                            matches!(
                                key,
                                Key::LeftArrow
                                    | Key::RightArrow
                                    | Key::UpArrow
                                    | Key::DownArrow
                                    | Key::Home
                                    | Key::End
                                    | Key::PageUp
                                    | Key::PageDown
                            ),
                        );
                        let _ = tx.send(Signal::Key {
                            escape: key == Key::Escape,
                        });
                        ctrl_a.then_some(Signal::Selected {
                            x: pos.0 as i32,
                            y: pos.1 as i32,
                            deliberate: true,
                            keyboard: true,
                        })
                    }
                    EventType::KeyRelease(key) => keys
                        .release(
                            matches!(key, Key::ControlLeft | Key::ControlRight),
                            matches!(key, Key::ShiftLeft | Key::ShiftRight),
                        )
                        .then_some(Signal::Selected {
                            x: pos.0 as i32,
                            y: pos.1 as i32,
                            deliberate: true,
                            keyboard: true,
                        }),
                    EventType::Wheel { .. } => Some(Signal::Wheel),
                    _ => None,
                };
                if let Some(signal) = signal {
                    let _ = tx.send(signal);
                }
            });
            if let Err(error) = result {
                warn!("Bulle de sélection : écoute de la souris impossible ({error:?})");
            }
        });
    }

    /// Crée la fenêtre de la bulle, ou la détruit, selon le réglage.
    pub fn set_window(app: &AppHandle, enabled: bool) {
        match app.get_webview_window(LABEL) {
            None if enabled => create_window(app),
            Some(window) if !enabled => {
                hide(app);
                let _ = window.destroy();
            }
            _ => {}
        }
    }

    fn create_window(app: &AppHandle) {
        let mut builder = WebviewWindowBuilder::new(
            app,
            LABEL,
            tauri::WebviewUrl::App("src/bubble/index.html".into()),
        )
        .title("Nova")
        .inner_size(360.0, 52.0)
        .resizable(false)
        .shadow(false)
        .maximizable(false)
        .minimizable(false)
        .closable(false)
        .accept_first_mouse(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .transparent(true)
        .focusable(false)
        .focused(false)
        .visible(false);
        if let Some(data_dir) = crate::portable::data_dir() {
            builder = builder.data_directory(data_dir.join("webview"));
        }
        if let Err(error) = builder.build() {
            warn!("Bulle de sélection : fenêtre non créée ({error})");
        }
    }

    fn worker(app: AppHandle, rx: mpsc::Receiver<Signal>) {
        let mut pressed = None;
        // Le geste arrivé pendant une lecture : il passe avant elle.
        let mut next = None;
        while let Some(signal) = next.take().or_else(|| rx.recv().ok()) {
            match signal {
                Signal::Press(x, y) => {
                    pressed = window_rect(Some((x, y)));
                    crate::after_paste::on_user_input(&app, Some((x, y)));
                    if VISIBLE.load(Ordering::Relaxed) && !inside(&app, x, y) {
                        // Une réponse affichée survit à un clic sur Nova : l'élève
                        // y arrête la consigne qu'il dicte.
                        let ours = pressed.is_some_and(|(window, _)| is_ours(window));
                        if !(ours && PINNED.load(Ordering::Relaxed)) {
                            hide(&app);
                        }
                    }
                }
                Signal::Selected {
                    x,
                    y,
                    deliberate,
                    keyboard,
                } => {
                    if inside(&app, x, y) {
                        continue;
                    }
                    // La fenêtre a suivi la souris : l'élève l'a déplacée, le texte
                    // était déjà sélectionné. Une bulle fermée ne revient pas.
                    let moved = |now| matches!((pressed, now), (Some((a, from)), Some((b, to))) if a == b && from != to);
                    if !keyboard && moved(window_rect(None)) {
                        continue;
                    }
                    let settings = crate::settings::get_settings(&app);
                    if !settings.selection_bubble_enabled {
                        continue;
                    }
                    // Nova lui-même, une application écartée par l'élève, ou un plein
                    // écran (un jeu, une présentation) : pas de bulle.
                    let (process, pid) = crate::auto_style::foreground_window_identity();
                    if pid == std::process::id()
                        || settings.selection_bubble_blocklist.contains(&process)
                        || foreground_is_fullscreen()
                    {
                        continue;
                    }
                    let read = || {
                        crate::auto_style::read_selection(
                            &settings.auto_style_blocklist,
                            MAX_CHARS,
                            x,
                            y,
                        )
                    };
                    let first = Duration::from_millis(if keyboard { 100 } else { 60 });
                    let selection = match read_patiently(&rx, first, read) {
                        Ok(selection) => selection,
                        Err(signal) => {
                            next = signal;
                            None
                        }
                    };
                    let Some(ReadSelection {
                        text,
                        editable,
                        lines,
                        ..
                    }) = selection
                    else {
                        debug!(
                            "Bulle : aucune sélection lue dans {process} (clavier : {keyboard}, interrompue : {})",
                            next.is_some()
                        );
                        continue;
                    };
                    // L'élève a changé d'application pendant la lecture.
                    if crate::auto_style::foreground_window_identity().1 != pid {
                        continue;
                    }
                    // Test de Sash (24/10) : cliquer ailleurs dans une page dont le
                    // texte restait sélectionné déplaçait la bulle sous le clic.
                    // Seulement si la bulle est encore là : bulle fermée, resélectionner
                    // le même texte doit la rouvrir (bug 0.6 a).
                    if let Ok(mut last) = LAST_TEXT.lock() {
                        if !deliberate && VISIBLE.load(Ordering::Relaxed) && *last == text {
                            continue;
                        }
                        last.clone_from(&text);
                    }
                    if let Ok(mut anchor) = ANCHOR.lock() {
                        *anchor = anchor_for(&lines, x, y, keyboard);
                    }
                    PINNED.store(false, Ordering::Relaxed);
                    TARGET_PID.store(pid, Ordering::Relaxed);
                    // Retenue pour « Remplacer » : le clic dans la bulle peut lui donner le focus.
                    crate::input::remember_text_target();
                    TARGET_WINDOW.store(crate::input::text_target(), Ordering::Relaxed);
                    let payload = ShowPayload {
                        text,
                        editable,
                        target: TargetWindow { process, pid },
                    };
                    // La bulle se montre quand elle a mesuré son contenu (`layout`).
                    if let Err(error) = app.emit_to(LABEL, SHOW_EVENT, payload) {
                        debug!("Bulle de sélection : {error}");
                    }
                }
                Signal::Key { escape } => {
                    crate::after_paste::on_user_input(&app, None);
                    if !VISIBLE.load(Ordering::Relaxed) {
                        continue;
                    }
                    if escape || !PINNED.load(Ordering::Relaxed) {
                        hide(&app);
                    } else if !FOCUSED.load(Ordering::Relaxed) {
                        // Alt+Tab vers une autre application.
                        hide_if_app_changed(&app);
                    }
                }
                Signal::Wheel => {
                    if VISIBLE.load(Ordering::Relaxed) && !PINNED.load(Ordering::Relaxed) {
                        hide(&app);
                    }
                }
            }
        }
    }

    /// Lit la sélection, en insistant : l'application la met à jour juste après
    /// le geste, et Chrome ne prépare le texte d'une page qu'à la première
    /// lecture (mesuré le 23/12 : 0,6 s sur une page courte, 5,5 s sur une longue).
    /// `Err` : l'élève a fait un autre geste, cette sélection n'est plus la bonne.
    pub(super) fn read_patiently<S, T>(
        rx: &mpsc::Receiver<S>,
        first: Duration,
        read: impl Fn() -> Option<T>,
    ) -> Result<Option<T>, Option<S>> {
        let started = Instant::now();
        let mut wait = first;
        loop {
            match rx.recv_timeout(wait) {
                Ok(signal) => return Err(Some(signal)),
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err(None),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            let selection = read();
            if selection.is_some() || started.elapsed() >= PATIENCE {
                return Ok(selection);
            }
            wait = Duration::from_millis(150);
        }
    }

    /// Une réponse affichée suit l'application d'où vient la sélection : elle
    /// se cache quand l'élève passe à une autre (elle restait par-dessus tout).
    fn hide_if_app_changed(app: &AppHandle) {
        std::thread::sleep(Duration::from_millis(150));
        let (_process, pid) = crate::auto_style::foreground_window_identity();
        if pid != 0 && pid != TARGET_PID.load(Ordering::Relaxed) && pid != std::process::id() {
            hide(app);
        }
    }

    fn is_ours(window: isize) -> bool {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
        let mut pid = 0;
        // SAFETY : lecture seule ; une fenêtre fermée laisse `pid` à zéro.
        unsafe { GetWindowThreadProcessId(HWND(window as _), Some(&mut pid)) };
        pid == std::process::id()
    }

    /// La fenêtre sous ce point, ou celle au premier plan, et sa place à l'écran.
    fn window_rect(point: Option<(i32, i32)>) -> Option<(isize, windows::Win32::Foundation::RECT)> {
        use windows::Win32::Foundation::{POINT, RECT};
        use windows::Win32::UI::WindowsAndMessaging::{
            GetAncestor, GetForegroundWindow, GetWindowRect, WindowFromPoint, GA_ROOT,
        };
        // SAFETY : lectures seules ; une fenêtre fermée entre-temps rend une erreur.
        unsafe {
            let window = match point {
                Some((x, y)) => GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT),
                None => GetForegroundWindow(),
            };
            let mut rect = RECT::default();
            GetWindowRect(window, &mut rect).ok()?;
            Some((window.0 as isize, rect))
        }
    }

    /// La fenêtre au premier plan couvre-t-elle tout son écran ? Un plein écran
    /// de lecture (PDF en F11) perd aussi la bulle : le prix d'un jeu tranquille.
    fn foreground_is_fullscreen() -> bool {
        use windows::Win32::Foundation::RECT;
        use windows::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect};

        unsafe {
            let window = GetForegroundWindow();
            if window.is_invalid() {
                return false;
            }
            let mut rect = RECT::default();
            if GetWindowRect(window, &mut rect).is_err() {
                return false;
            }
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            let monitor = MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST);
            GetMonitorInfoW(monitor, &mut info).as_bool() && rect == info.rcMonitor
        }
    }

    /// Le texte d'origine est-il toujours sélectionné ? Sinon « Remplacer »
    /// collerait au nouvel endroit du curseur. Rend les blancs qui l'entourent.
    pub fn still_selected(app: &AppHandle, original: &str) -> Option<(String, String)> {
        let (x, y) = ANCHOR
            .lock()
            .map(|a| (a.x, (a.top + a.bottom) / 2))
            .unwrap_or((0, 0));
        let settings = crate::settings::get_settings(app);
        crate::auto_style::read_selection(&settings.auto_style_blocklist, MAX_CHARS, x, y)
            .filter(|selection| selection.text == original.trim())
            .map(|selection| selection.edges)
    }

    fn inside(app: &AppHandle, x: i32, y: i32) -> bool {
        let Some(window) = app.get_webview_window(LABEL) else {
            return false;
        };
        if !VISIBLE.load(Ordering::Relaxed) {
            return false;
        }
        match (window.outer_position(), window.outer_size()) {
            (Ok(at), Ok(size)) => {
                x >= at.x
                    && y >= at.y
                    && x < at.x + size.width as i32
                    && y < at.y + size.height as i32
            }
            _ => false,
        }
    }

    pub fn hide(app: &AppHandle) {
        VISIBLE.store(false, Ordering::Relaxed);
        PINNED.store(false, Ordering::Relaxed);
        if let Some(window) = app.get_webview_window(LABEL) {
            if FOCUSED.swap(false, Ordering::Relaxed) {
                let _ = window.set_focusable(false);
            }
            let _ = window.hide();
            let _ = app.emit_to(LABEL, HIDE_EVENT, ());
        }
    }

    pub fn focus(app: &AppHandle, focused: bool) {
        let Some(window) = app.get_webview_window(LABEL) else {
            return;
        };
        if focused {
            FOCUSED.store(true, Ordering::Relaxed);
            let _ = window.set_focusable(true);
            let _ = window.set_focus();
        } else if FOCUSED.swap(false, Ordering::Relaxed) {
            let _ = window.set_focusable(false);
            restore_target();
        }
    }

    /// Ramène devant la fenêtre d'où vient la sélection.
    pub fn restore_target() {
        crate::input::set_text_target(TARGET_WINDOW.load(Ordering::Relaxed));
        crate::input::restore_text_target();
    }

    /// Place la bulle contre la ligne sélectionnée, dans la zone de travail de
    /// son écran : jamais sous la barre des tâches.
    pub fn layout(app: &AppHandle, width: f64, height: f64, pinned: bool) -> Result<(), String> {
        let window = app
            .get_webview_window(LABEL)
            .ok_or_else(|| "bubble window missing".to_string())?;
        let anchor = *ANCHOR.lock().map_err(|e| e.to_string())?;
        let y = (anchor.top + anchor.bottom) / 2;
        let monitor = app
            .available_monitors()
            .map_err(|e| e.to_string())?
            .into_iter()
            .find(|m| {
                let (p, s) = (m.position(), m.size());
                anchor.x >= p.x
                    && y >= p.y
                    && anchor.x < p.x + s.width as i32
                    && y < p.y + s.height as i32
            })
            .or_else(|| window.primary_monitor().ok().flatten())
            .ok_or_else(|| "no monitor".to_string())?;
        let scale = monitor.scale_factor();
        let size = (
            (width * scale).round() as i32,
            (height * scale).round() as i32,
        );
        let area = monitor.work_area();
        let (left, top) = (area.position.x, area.position.y);
        let area = (
            left,
            top,
            left + area.size.width as i32,
            top + area.size.height as i32,
        );
        let at = place(anchor, size, area, scale);

        set_bounds(&window, at, size)?;
        // Changer d'écran peut changer l'échelle : Windows redimensionne alors
        // la fenêtre pendant le déplacement. Un second appel la remet juste.
        if window
            .outer_size()
            .is_ok_and(|now| (now.width as i32, now.height as i32) != size)
        {
            set_bounds(&window, at, size)?;
        }
        PINNED.store(pinned, Ordering::Relaxed);
        if !VISIBLE.swap(true, Ordering::Relaxed) {
            window.show().map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Place, taille et premier plan en un seul geste : la bulle ne passe plus
    /// par une position intermédiaire, et ne prend pas le focus.
    fn set_bounds(
        window: &WebviewWindow,
        (x, y): (i32, i32),
        (w, h): (i32, i32),
    ) -> Result<(), String> {
        use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE};
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        // SAFETY: la fenêtre est la nôtre, et `window` la garde en vie pendant l'appel.
        unsafe { SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, w, h, SWP_NOACTIVATE) }
            .map_err(|e| e.to_string())
    }
}

/// Hors de Windows, la bulle n'existe pas : l'accessibilité qui lit la
/// sélection sans presse-papiers est propre à Windows.
#[cfg(not(target_os = "windows"))]
mod platform {
    use tauri::AppHandle;

    pub fn start(_app: &AppHandle) {}

    pub fn set_window(_app: &AppHandle, _enabled: bool) {}

    pub fn hide(_app: &AppHandle) {}

    pub fn focus(_app: &AppHandle, _focused: bool) {}

    pub fn restore_target() {}

    pub fn still_selected(_app: &AppHandle, _original: &str) -> Option<(String, String)> {
        Some(Default::default())
    }

    pub fn layout(
        _app: &AppHandle,
        _width: f64,
        _height: f64,
        _pinned: bool,
    ) -> Result<(), String> {
        Ok(())
    }
}

pub use platform::start;

/// La bulle a mesuré son contenu : la placer et la montrer.
#[tauri::command]
#[specta::specta]
pub fn selection_bubble_layout(
    app: AppHandle,
    width: f64,
    height: f64,
    pinned: bool,
) -> Result<(), String> {
    platform::layout(&app, width, height, pinned)
}

#[tauri::command]
#[specta::specta]
pub fn selection_bubble_hide(app: AppHandle) {
    platform::hide(&app);
}

/// Donne le clavier à la bulle le temps d'écrire une consigne, puis le rend à
/// l'application de l'élève.
#[tauri::command(async)]
#[specta::specta]
pub fn selection_bubble_focus(app: AppHandle, focused: bool) {
    platform::focus(&app, focused);
}

/// Remplace la sélection de l'élève par `result` (Corriger, Simplifier).
///
/// La sélection est toujours active dans l'application, même si la bulle a pris
/// le clavier un moment : le collage la remplace. Refusé si la fenêtre a changé.
///
/// `async` : sur le fil principal, COM est déjà en mode STA et relire la
/// sélection échoue toujours ; « Remplacer » répondait « Fenêtre changée ».
#[tauri::command(async)]
#[specta::specta]
pub fn selection_bubble_replace(
    app: AppHandle,
    result: String,
    original: String,
    target: TargetWindow,
) -> Result<(), CommandError> {
    // Avant de relire la sélection : ramener la fenêtre de l'élève si la bulle a pris le
    // focus au clic (sinon on lisait la bulle et on affichait « Fenêtre changée »).
    platform::restore_target();
    let Some((before, after)) = platform::still_selected(&app, &original) else {
        log::info!("Remplacer dans {} : sélection perdue", target.process);
        return Err(CommandError::TargetChanged);
    };
    let text = format!("{before}{}{after}", result.trim());
    // La bulle reste jusqu'à la preuve du collage : si l'application n'a rien
    // pris, le résultat est encore là, à copier.
    crate::nova_commands::paste_preserving_clipboard(&app, &text, &target, || {
        platform::still_selected(&app, &original).is_some()
    })?;
    selection_bubble_hide(app);
    Ok(())
}

/// Les applications sans bulle (« Ne plus afficher dans cette application »).
#[tauri::command]
#[specta::specta]
pub fn change_selection_bubble_blocklist_setting(
    app: AppHandle,
    blocklist: Vec<String>,
) -> Result<(), String> {
    let mut settings = crate::settings::get_settings(&app);
    settings.selection_bubble_blocklist = blocklist;
    crate::settings::write_settings(&app, settings);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn change_selection_bubble_enabled_setting(
    app: AppHandle,
    enabled: bool,
) -> Result<(), String> {
    let mut settings = crate::settings::get_settings(&app);
    settings.selection_bubble_enabled = enabled;
    crate::settings::write_settings(&app, settings);
    // Créer une fenêtre dans une commande synchrone bloque sous Windows.
    std::thread::spawn(move || platform::set_window(&app, enabled));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{anchor_for, place, Anchor, KeyTracker};

    #[cfg(target_os = "windows")]
    #[test]
    fn a_slow_application_is_read_again_until_the_next_gesture() {
        use super::platform::read_patiently;
        use std::{cell::Cell, sync::mpsc, time::Duration};
        let (tx, rx) = mpsc::channel::<u8>();
        let tries = Cell::new(0);
        // Le texte n'arrive qu'à la quatrième lecture, comme dans Chrome.
        let slow = || {
            tries.set(tries.get() + 1);
            (tries.get() >= 4).then_some("texte")
        };
        assert_eq!(read_patiently(&rx, Duration::ZERO, slow), Ok(Some("texte")));
        // Un geste déjà en attente passe avant une lecture périmée.
        tx.send(7).unwrap();
        tries.set(0);
        assert_eq!(read_patiently(&rx, Duration::ZERO, slow), Err(Some(7)));
        assert_eq!(tries.get(), 0);
    }

    /// Trois lignes de 20 px, de y = 100 à y = 160.
    const LINES: [[f64; 4]; 3] = [
        [50.0, 100.0, 300.0, 20.0],
        [50.0, 120.0, 300.0, 20.0],
        [50.0, 140.0, 80.0, 20.0],
    ];
    /// Un écran de 1920 × 1080 dont la barre des tâches prend 48 px.
    const AREA: (i32, i32, i32, i32) = (0, 0, 1920, 1032);

    #[test]
    fn the_bubble_leaves_the_selected_lines_visible() {
        // Glissé vers le bas : sous la dernière ligne. Vers le haut : au-dessus de la première.
        let down = anchor_for(&LINES, 120, 155, false);
        assert_eq!((down.bottom, down.above), (160, false));
        assert_eq!(place(down, (300, 50), AREA, 1.0), (104, 160));
        let up = anchor_for(&LINES, 60, 104, false);
        assert_eq!((up.top, up.above), (100, true));
        assert_eq!(place(up, (300, 50), AREA, 1.0), (44, 50));
    }

    #[test]
    fn a_keyboard_selection_ignores_the_mouse() {
        let anchor = anchor_for(&LINES, 1800, 900, true);
        assert_eq!((anchor.x, anchor.bottom, anchor.above), (50, 160, false));
    }

    #[test]
    fn a_missing_or_wrong_rectangle_falls_back_to_the_pointer() {
        let pointer = Anchor {
            x: 700,
            top: 588,
            bottom: 612,
            above: false,
        };
        assert_eq!(anchor_for(&[], 700, 600, false), pointer);
        assert_eq!(anchor_for(&LINES, 700, 600, false), pointer);
        assert_eq!(anchor_for(&[[0.0; 4]], 700, 600, true), pointer);
    }

    #[test]
    fn the_bubble_stays_out_of_the_taskbar_and_on_screen() {
        let low = anchor_for(&[[1850.0, 990.0, 60.0, 20.0]], 1900, 1000, false);
        // Sans place dessous : au-dessus de la ligne, et rentrée à droite.
        assert_eq!(place(low, (300, 50), AREA, 1.0), (1620, 940));
        // Une carte plus haute que l'écran libre commence en haut.
        assert_eq!(place(low, (300, 1200), AREA, 1.0).1, 0);
    }

    #[test]
    fn ctrl_a_is_detected_while_ctrl_is_held() {
        let mut keys = KeyTracker::default();
        assert!(!keys.press(true, false, false, false));
        assert!(keys.press(false, false, true, false));
        keys.release(true, false);
        assert!(
            !keys.press(false, false, true, false),
            "A seul n'est pas Ctrl + A"
        );
    }

    #[test]
    fn shift_selection_fires_once_on_release() {
        let mut keys = KeyTracker::default();
        keys.press(false, true, false, false);
        keys.press(false, false, false, true);
        keys.press(false, false, false, true);
        assert!(keys.release(false, true));
        assert!(!keys.release(false, true));
    }

    #[test]
    fn shift_alone_or_arrows_alone_select_nothing() {
        let mut keys = KeyTracker::default();
        keys.press(false, true, false, false);
        assert!(!keys.release(false, true), "Maj seule (une majuscule)");
        keys.press(false, false, false, true);
        assert!(!keys.release(false, false), "une flèche sans Maj");
    }
}
