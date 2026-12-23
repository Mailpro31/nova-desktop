//! L'orbe Nova en icône, dessinée à la taille exacte et dans la couleur choisie.
//!
//! Tauri prend la première image d'`icon.ico` (16 px) pour la fenêtre, et
//! Windows l'agrandissait dans la barre des tâches : l'icône était floue.

use std::sync::Mutex;
use tauri::image::Image;
use tauri::AppHandle;

type Stops = [[u8; 3]; 5];

/// Le thème « nova » de `src/lib/orbTheme.ts`, en attendant le choix de l'élève.
static STOPS: Mutex<Stops> = Mutex::new([
    [0xFF, 0xFF, 0xFF],
    [0xDF, 0xE7, 0xFA],
    [0xAE, 0xBE, 0xEC],
    [0x93, 0xA6, 0xE0],
    [0x7E, 0x92, 0xD6],
]);

fn parse_stops(colors: &[String]) -> Option<Stops> {
    let mut stops = Stops::default();
    if colors.len() != stops.len() {
        return None;
    }
    for (stop, color) in stops.iter_mut().zip(colors) {
        let hex = color.strip_prefix('#').filter(|hex| hex.len() == 6)?;
        let [_, r, g, b] = u32::from_str_radix(hex, 16).ok()?.to_be_bytes();
        *stop = [r, g, b];
    }
    Some(stops)
}

/// Couleur en un point de l'orbe (0..1 dans son carré) : le dégradé et le reflet
/// du logo de l'application (`HandyHand.tsx`).
fn color_at(stops: &Stops, x: f32, y: f32) -> [f32; 3] {
    const OFFSETS: [f32; 5] = [0.0, 0.18, 0.45, 0.72, 1.0];
    let t = ((x - 0.34).hypot(y - 0.30) / 0.78).min(1.0);
    let next = OFFSETS.iter().position(|&o| t <= o).unwrap_or(4).max(1);
    let mix = (t - OFFSETS[next - 1]) / (OFFSETS[next] - OFFSETS[next - 1]);
    let (sin, cos) = 18f32.to_radians().sin_cos();
    let (dx, dy) = (x - 23.0 / 60.0, y - 17.0 / 60.0);
    let shine = 0.9
        * (1.0 - ((dx * cos - dy * sin) * 60.0 / 11.0).hypot((dx * sin + dy * cos) * 60.0 / 7.0))
            .max(0.0);
    std::array::from_fn(|c| {
        let base = stops[next - 1][c] as f32 * (1.0 - mix) + stops[next][c] as f32 * mix;
        base + (255.0 - base) * shine
    })
}

fn render(stops: &Stops, size: u32) -> Vec<u8> {
    let radius = size as f32 * 30.0 / 64.0;
    let center = size as f32 / 2.0;
    let mut rgba = Vec::with_capacity((size * size * 4) as usize);
    for y in 0..size {
        for x in 0..size {
            let (px, py) = (x as f32 + 0.5 - center, y as f32 + 0.5 - center);
            // Le bord s'estompe sur un pixel : rond, sans escalier.
            let cover = (radius - px.hypot(py) + 0.5).clamp(0.0, 1.0);
            let unit = |p: f32| p / (2.0 * radius) + 0.5;
            rgba.extend(color_at(stops, unit(px), unit(py)).map(|c| c.round() as u8));
            rgba.push((cover * 255.0).round() as u8);
        }
    }
    rgba
}

/// L'orbe dans la couleur choisie, en `size` × `size` pixels.
pub fn image(size: u32) -> Image<'static> {
    let stops = *STOPS.lock().unwrap_or_else(|e| e.into_inner());
    Image::new_owned(render(&stops, size), size, size)
}

/// Met la couleur choisie dans la barre de titre, la barre des tâches et la zone
/// de notification. Le choix vit dans l'interface, qui l'envoie à chaque lancement.
#[tauri::command]
#[specta::specta]
pub fn change_orb_icon(app: AppHandle, colors: Vec<String>) -> Result<(), String> {
    let stops = parse_stops(&colors).ok_or("Couleurs d'orbe invalides")?;
    *STOPS.lock().unwrap_or_else(|e| e.into_inner()) = stops;
    #[cfg(target_os = "windows")]
    apply_to_window(&app);
    crate::tray::refresh_tray_icon(&app);
    Ok(())
}

/// Pose les deux icônes de la fenêtre, à l'échelle de l'écran.
#[cfg(target_os = "windows")]
pub fn apply_to_window(app: &AppHandle) {
    use tauri::Manager;
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateIcon, DestroyIcon, SendMessageW, HICON, ICON_BIG, WM_SETICON,
    };

    /// La grande icône en place : Windows ne la libère pas pour nous.
    static BIG: Mutex<isize> = Mutex::new(0);

    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let pixels = |size: f64| (size * scale).round() as u32;
    // Barre de titre.
    if let Err(e) = window.set_icon(image(pixels(16.0))) {
        log::warn!("Icône de la fenêtre non posée : {e}");
    }
    // Barre des tâches : Tauri ne sait pas poser celle-ci. Elle s'affiche en
    // 24 px ; le double, réduit par Windows, reste net partout.
    let Ok(hwnd) = window.hwnd() else { return };
    let size = pixels(48.0);
    let big = image(size);
    let bgra: Vec<u8> = big
        .rgba()
        .chunks_exact(4)
        .flat_map(|p| [p[2], p[1], p[0], p[3]])
        .collect();
    // Masque d'un bit par pixel, lignes alignées sur 16 bits. Vide : l'alpha suffit.
    let mask = vec![0u8; (size.div_ceil(16) * 2 * size) as usize];
    let mut current = BIG.lock().unwrap_or_else(|e| e.into_inner());
    // SAFETY: les deux tampons ont la taille annoncée et Windows les copie. La
    // fenêtre est vivante, et l'ancienne icône n'est libérée qu'une fois remplacée.
    unsafe {
        match CreateIcon(
            None,
            size as i32,
            size as i32,
            1,
            32,
            mask.as_ptr(),
            bgra.as_ptr(),
        ) {
            Ok(icon) => {
                SendMessageW(
                    hwnd,
                    WM_SETICON,
                    Some(WPARAM(ICON_BIG as usize)),
                    Some(LPARAM(icon.0 as isize)),
                );
                if *current != 0 {
                    let _ = DestroyIcon(HICON(*current as *mut _));
                }
                *current = icon.0 as isize;
            }
            Err(e) => log::warn!("Icône de la barre des tâches non posée : {e}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_orb_is_round_and_keeps_its_colours() {
        let red = [
            [255, 255, 255],
            [200, 0, 0],
            [200, 0, 0],
            [200, 0, 0],
            [200, 0, 0],
        ];
        for size in [16, 24, 48] {
            let rgba = render(&red, size);
            assert_eq!(rgba.len(), (size * size * 4) as usize);
            let pixel = |x: u32, y: u32| {
                let at = ((y * size + x) * 4) as usize;
                &rgba[at..at + 4]
            };
            assert_eq!(pixel(0, 0)[3], 0, "coin transparent");
            assert_eq!(pixel(size / 2, size * 3 / 4), [200, 0, 0, 255]);
        }
    }

    #[test]
    fn only_five_hex_colours_are_accepted() {
        let colours = |c: &str, n: usize| vec![c.to_string(); n];
        assert_eq!(
            parse_stops(&colours("#7E92D6", 5)),
            Some([[126, 146, 214]; 5])
        );
        assert_eq!(parse_stops(&colours("#7E92D6", 4)), None);
        assert_eq!(parse_stops(&colours("red", 5)), None);
        assert_eq!(parse_stops(&colours("#éééé", 5)), None);
    }
}
