//! GStreamer on Linux: the best AAC encoder element the system has, framed as ADTS by
//! `aacparse` and written unbuffered, so each frame reaches the file as it is made.

use std::path::Path;

use gstreamer as gst;
use gstreamer::prelude::*;
use gstreamer_app::AppSrc;

use super::{AdtsSink, SinkError};
use crate::{FILE_RATE, Quality};

/// FFmpeg's encoder (gst-libav) first: the best of the three at voice bit rates, and it holds
/// the Hi-Fi one.
const ENCODERS: [&str; 3] = ["avenc_aac", "fdkaacenc", "voaacenc"];

fn bit_rate(quality: Quality, encoder: &str) -> i32 {
    match quality {
        Quality::Voice => 64_000,
        // Asked for more in mono, this encoder falls back to 64 kbps and says nothing.
        Quality::HiFi if encoder == "voaacenc" => 160_000,
        Quality::HiFi => 192_000,
    }
}

pub struct GstSink {
    pipeline: gst::Pipeline,
    source: AppSrc,
}

fn element(name: &str) -> Result<gst::Element, SinkError> {
    gst::ElementFactory::make(name)
        .build()
        .map_err(|_| SinkError(format!("GStreamer element {name} is not installed")))
}

/// The name of the AAC encoder this system will use, if it has one.
pub fn encoder_name() -> Option<&'static str> {
    gst::init().ok()?;
    ENCODERS
        .into_iter()
        .find(|name| gst::ElementFactory::find(name).is_some())
}

impl GstSink {
    pub fn create(path: &Path, quality: Quality) -> Result<Self, SinkError> {
        gst::init().map_err(|e| SinkError(format!("GStreamer: {e}")))?;
        let encoder_name = encoder_name()
            .ok_or_else(|| SinkError("no AAC encoder: install gstreamer1.0-libav".into()))?;
        let caps = gst::Caps::builder("audio/x-raw")
            .field("format", "F32LE")
            .field("rate", FILE_RATE as i32)
            .field("channels", 1)
            .field("layout", "interleaved")
            .build();
        let source = AppSrc::builder()
            .caps(&caps)
            .format(gst::Format::Time)
            .is_live(false)
            .build();
        let convert = element("audioconvert")?;
        let encoder = element(encoder_name)?;
        encoder.set_property("bitrate", bit_rate(quality, encoder_name));
        let parse = element("aacparse")?;
        let adts = element("capsfilter")?;
        adts.set_property(
            "caps",
            gst::Caps::builder("audio/mpeg")
                .field("mpegversion", 4)
                .field("stream-format", "adts")
                .build(),
        );
        let file = element("filesink")?;
        file.set_property("location", path.to_string_lossy().as_ref());
        file.set_property_from_str("buffer-mode", "unbuffered");
        file.set_property("sync", false);

        let pipeline = gst::Pipeline::new();
        let elements = [
            source.upcast_ref(),
            &convert,
            &encoder,
            &parse,
            &adts,
            &file,
        ];
        pipeline
            .add_many(elements)
            .map_err(|e| SinkError(format!("build the pipeline: {e}")))?;
        gst::Element::link_many(elements).map_err(|e| SinkError(format!("link: {e}")))?;
        pipeline
            .set_state(gst::State::Playing)
            .map_err(|e| SinkError(format!("start: {e}")))?;
        Ok(Self { pipeline, source })
    }

    fn stop(&self) {
        let _ = self.pipeline.set_state(gst::State::Null);
    }
}

impl AdtsSink for GstSink {
    fn write(&mut self, samples: &[f32]) -> Result<(), SinkError> {
        if samples.is_empty() {
            return Ok(());
        }
        // The pipeline reports a failure (a full disk, an encoder that stopped) on its bus,
        // not on the push: looked at with every piece, so a failure is counted, not silent.
        if let Some(bus) = self.pipeline.bus()
            && let Some(message) = bus.pop_filtered(&[gst::MessageType::Error])
            && let gst::MessageView::Error(e) = message.view()
        {
            return Err(SinkError(format!("encode: {}", e.error())));
        }
        let bytes: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
        self.source
            .push_buffer(gst::Buffer::from_mut_slice(bytes))
            .map(|_| ())
            .map_err(|e| SinkError(format!("write: {e}")))
    }

    fn close(self: Box<Self>) -> Result<(), SinkError> {
        let _ = self.source.end_of_stream();
        let bus = self
            .pipeline
            .bus()
            .ok_or_else(|| SinkError("no bus".into()))?;
        let result = match bus.timed_pop_filtered(
            gst::ClockTime::from_seconds(10),
            &[gst::MessageType::Eos, gst::MessageType::Error],
        ) {
            Some(msg) => match msg.view() {
                gst::MessageView::Error(e) => Err(SinkError(format!("close: {}", e.error()))),
                _ => Ok(()),
            },
            None => Err(SinkError("close: the encoder did not finish".into())),
        };
        self.stop();
        result
    }
}

impl Drop for GstSink {
    fn drop(&mut self) {
        self.stop();
    }
}
