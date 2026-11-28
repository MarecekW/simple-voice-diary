//! The 7-byte ADTS header in front of each raw AAC-LC frame, for an encoder that gives raw
//! frames (Media Foundation). Mono, 48 kHz, no CRC.

/// AAC-LC's audio object type (2), minus one, as ADTS writes it.
const PROFILE_LC: u8 = 1;
/// 48 kHz in the ADTS sampling-frequency table.
const RATE_48K: u8 = 3;
const MONO: u8 = 1;

pub fn header(payload: usize) -> [u8; 7] {
    let length = payload + 7;
    [
        0xFF,
        0xF1,
        (PROFILE_LC << 6) | (RATE_48K << 2) | (MONO >> 2),
        ((MONO & 3) << 6) | ((length >> 11) & 0x03) as u8,
        ((length >> 3) & 0xFF) as u8,
        (((length & 0x07) << 5) as u8) | 0x1F,
        0xFC,
    ]
}

#[cfg(test)]
mod tests {
    use super::header;

    #[test]
    fn describes_a_mono_48_khz_lc_frame_and_its_length() {
        let h = header(300);
        assert_eq!(h[0], 0xFF);
        assert_eq!(h[1] & 0xF6, 0xF0, "sync word, MPEG-4, layer 0");
        assert_eq!(h[1] & 0x01, 1, "no CRC");
        assert_eq!(h[2] >> 6, 1, "AAC-LC");
        assert_eq!((h[2] >> 2) & 0x0F, 3, "48 kHz");
        assert_eq!(((h[2] & 1) << 2) | (h[3] >> 6), 1, "mono");
        let length =
            (usize::from(h[3] & 3) << 11) | (usize::from(h[4]) << 3) | usize::from(h[5] >> 5);
        assert_eq!(length, 307);
    }
}
