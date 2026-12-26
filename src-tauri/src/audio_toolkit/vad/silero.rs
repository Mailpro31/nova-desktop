use anyhow::Result;
use std::path::Path;

use vad_rs::Vad;

use super::{VadFrame, VoiceActivityDetector};
use crate::audio_toolkit::constants;

const SILERO_FRAME_MS: u32 = 30;
const SILERO_FRAME_SAMPLES: usize =
    (constants::WHISPER_SAMPLE_RATE * SILERO_FRAME_MS / 1000) as usize;

/// Amplitude visée pour le son donné au détecteur, et gain maximal.
const TARGET_PEAK: f32 = 0.1;
const MAX_DETECTION_GAIN: f32 = 10.0;
/// Oubli de la crête par trame de 30 ms : un bip au début ne doit pas faire
/// passer pour forte la voix faible qui suit.
const PEAK_DECAY: f32 = 0.95;
/// Une fois l'élève entendu, son niveau reste la référence : sinon le gain
/// montait pendant ses pauses et gardait les voix des voisins (simulé le 26/12 :
/// jusqu'à 13,9 s sur 14 s de pause, contre 4,4 s).
/// shortcut: des voisins presque aussi forts que l'élève passent encore, comme
/// avant ; reconnaître le locuteur si les classes s'en plaignent.
const PEAK_DECAY_AFTER_SPEECH: f32 = 0.999;

/// Écart entre la limite pour entrer dans la parole et celle pour en sortir.
/// Avec une seule limite, une voix faible ou hachée tombait dessous au milieu
/// d'une phrase : 5,5 s gardées sur 24,5 s, contre 21,5 s (mesuré le 26/12).
const EXIT_MARGIN: f32 = 0.15;

/// Gain appliqué à la seule copie que lit le détecteur. Sur une voix très
/// faible dans un peu de bruit, Silero manquait jusqu'à 7 s de début de dictée,
/// et tout était reconnu une fois amplifié (mesuré le 26/12).
fn detection_gain(peak: &mut f32, heard: bool, frame: &[f32]) -> f32 {
    let decay = if heard {
        PEAK_DECAY_AFTER_SPEECH
    } else {
        PEAK_DECAY
    };
    let loudest = frame.iter().fold(0.0_f32, |max, s| max.max(s.abs()));
    *peak = loudest.max(*peak * decay);
    (TARGET_PEAK / peak.max(f32::EPSILON)).clamp(1.0, MAX_DETECTION_GAIN)
}

fn limit(threshold: f32, in_speech: bool) -> f32 {
    if in_speech {
        threshold - EXIT_MARGIN
    } else {
        threshold
    }
}

pub struct SileroVad {
    engine: Vad,
    threshold: f32,
    peak: f32,
    in_speech: bool,
    /// La parole a déjà été reconnue dans cette dictée.
    heard: bool,
}

impl SileroVad {
    pub fn new<P: AsRef<Path>>(model_path: P, threshold: f32) -> Result<Self> {
        if !(0.0..=1.0).contains(&threshold) {
            anyhow::bail!("threshold must be between 0.0 and 1.0");
        }

        Ok(Self {
            engine: Vad::new(&model_path, constants::WHISPER_SAMPLE_RATE as usize)
                .map_err(|e| anyhow::anyhow!("Failed to create VAD: {e}"))?,
            threshold,
            peak: 0.0,
            in_speech: false,
            heard: false,
        })
    }
}

impl VoiceActivityDetector for SileroVad {
    fn push_frame<'a>(&'a mut self, frame: &'a [f32]) -> Result<VadFrame<'a>> {
        if frame.len() != SILERO_FRAME_SAMPLES {
            anyhow::bail!(
                "expected {SILERO_FRAME_SAMPLES} samples, got {}",
                frame.len()
            );
        }

        let gain = detection_gain(&mut self.peak, self.heard, frame);
        let heard: Vec<f32> = frame.iter().map(|s| s * gain).collect();
        let result = self
            .engine
            .compute(&heard)
            .map_err(|e| anyhow::anyhow!("Silero VAD error: {e}"))?;

        if result.prob > limit(self.threshold, self.in_speech) {
            Ok(VadFrame::Speech(frame))
        } else {
            Ok(VadFrame::Noise)
        }
    }

    fn set_in_speech(&mut self, in_speech: bool) {
        self.in_speech = in_speech;
        self.heard |= in_speech;
    }

    fn reset(&mut self) {
        // Clear the Silero LSTM hidden/cell state so a new session doesn't
        // inherit recurrent context from the previous recording.
        self.engine.reset();
        self.peak = 0.0;
        self.in_speech = false;
        self.heard = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_faint_voice_is_amplified_and_a_normal_one_is_not() {
        assert_eq!(
            detection_gain(&mut 0.0, false, &[0.005; 480]),
            MAX_DETECTION_GAIN
        );
        assert_eq!(detection_gain(&mut 0.0, false, &[0.3; 480]), 1.0);
        assert_eq!(
            detection_gain(&mut 0.0, false, &[0.0; 480]),
            MAX_DETECTION_GAIN
        );
    }

    #[test]
    fn a_beep_does_not_hide_the_faint_voice_that_follows() {
        let mut peak = 0.0;
        assert_eq!(detection_gain(&mut peak, false, &[0.5; 480]), 1.0);
        // Trois secondes plus tard, la voix faible est amplifiée.
        let gain = (0..100).fold(1.0, |_, _| detection_gain(&mut peak, false, &[0.005; 480]));
        assert_eq!(gain, MAX_DETECTION_GAIN);
    }

    #[test]
    fn a_pause_does_not_amplify_the_neighbours() {
        let mut peak = 0.0;
        detection_gain(&mut peak, true, &[0.3; 480]);
        // Dix secondes de pause, avec des voisins au loin.
        let gain = (0..333).fold(1.0, |_, _| detection_gain(&mut peak, true, &[0.005; 480]));
        assert_eq!(gain, 1.0);
    }
}
