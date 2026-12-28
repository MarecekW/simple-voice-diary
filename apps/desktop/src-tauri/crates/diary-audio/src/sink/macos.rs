//! AudioToolbox's AAC encoder through ExtAudioFile: an `.aac` file of type ADTS, fed mono float at
//! 48 kHz.

use std::ffi::c_void;
use std::path::Path;
use std::ptr::{self, NonNull};

use objc2_audio_toolbox::{
    AudioConverterRef, AudioConverterSetProperty, AudioFileFlags, ExtAudioFileCreateWithURL,
    ExtAudioFileDispose, ExtAudioFileGetProperty, ExtAudioFileRef, ExtAudioFileSetProperty,
    ExtAudioFileWrite, kAudioConverterEncodeBitRate, kAudioFileAAC_ADTSType,
    kExtAudioFileProperty_AudioConverter, kExtAudioFileProperty_ClientDataFormat,
    kExtAudioFileProperty_ConverterConfig,
};
use objc2_core_audio_types::{
    AudioBuffer, AudioBufferList, AudioStreamBasicDescription, kAudioFormatFlagIsFloat,
    kAudioFormatFlagIsPacked, kAudioFormatLinearPCM, kAudioFormatMPEG4AAC,
};
use objc2_core_foundation::CFURL;

use super::{AdtsSink, SinkError};
use crate::{FILE_RATE, Quality};

fn bit_rate(quality: Quality) -> u32 {
    match quality {
        Quality::Voice => 64_000,
        Quality::HiFi => 192_000,
    }
}

pub struct ExtAudioFileSink {
    file: ExtAudioFileRef,
}

// The file is used from one thread at a time: the sink is moved to the writer thread whole.
unsafe impl Send for ExtAudioFileSink {}

fn check(status: i32, what: &str) -> Result<(), SinkError> {
    if status == 0 {
        Ok(())
    } else {
        Err(SinkError(format!("{what}: OSStatus {status}")))
    }
}

impl ExtAudioFileSink {
    pub fn create(path: &Path, quality: Quality) -> Result<Self, SinkError> {
        let url = CFURL::from_file_path(path).ok_or_else(|| SinkError("bad path".into()))?;
        let mut aac = AudioStreamBasicDescription {
            mSampleRate: f64::from(FILE_RATE),
            mFormatID: kAudioFormatMPEG4AAC,
            mFormatFlags: 0,
            mBytesPerPacket: 0,
            mFramesPerPacket: 1024,
            mBytesPerFrame: 0,
            mChannelsPerFrame: 1,
            mBitsPerChannel: 0,
            mReserved: 0,
        };
        let mut file: ExtAudioFileRef = ptr::null_mut();
        // SAFETY: every pointer is to a live local for the length of the call.
        unsafe {
            check(
                ExtAudioFileCreateWithURL(
                    &url,
                    kAudioFileAAC_ADTSType,
                    NonNull::from(&mut aac),
                    ptr::null(),
                    AudioFileFlags::EraseFile.0,
                    NonNull::from(&mut file),
                ),
                "create the file",
            )?;
        }
        let sink = Self { file };
        let mut client = AudioStreamBasicDescription {
            mSampleRate: f64::from(FILE_RATE),
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
            mBytesPerPacket: 4,
            mFramesPerPacket: 1,
            mBytesPerFrame: 4,
            mChannelsPerFrame: 1,
            mBitsPerChannel: 32,
            mReserved: 0,
        };
        // SAFETY: `sink.file` is open; the property data are live locals of the sizes given.
        unsafe {
            check(
                ExtAudioFileSetProperty(
                    sink.file,
                    kExtAudioFileProperty_ClientDataFormat,
                    size_of::<AudioStreamBasicDescription>() as u32,
                    NonNull::from(&mut client).cast::<c_void>(),
                ),
                "set the input format",
            )?;
            let mut converter: AudioConverterRef = ptr::null_mut();
            let mut size = size_of::<AudioConverterRef>() as u32;
            check(
                ExtAudioFileGetProperty(
                    sink.file,
                    kExtAudioFileProperty_AudioConverter,
                    NonNull::from(&mut size),
                    NonNull::from(&mut converter).cast::<c_void>(),
                ),
                "find the encoder",
            )?;
            let mut rate = bit_rate(quality);
            check(
                AudioConverterSetProperty(
                    converter,
                    kAudioConverterEncodeBitRate,
                    size_of::<u32>() as u32,
                    NonNull::from(&mut rate).cast::<c_void>(),
                ),
                "set the bit rate",
            )?;
            // A null configuration tells the file to take up the converter's new settings.
            let mut none: *const c_void = ptr::null();
            check(
                ExtAudioFileSetProperty(
                    sink.file,
                    kExtAudioFileProperty_ConverterConfig,
                    size_of::<*const c_void>() as u32,
                    NonNull::from(&mut none).cast::<c_void>(),
                ),
                "apply the bit rate",
            )?;
        }
        Ok(sink)
    }
}

impl AdtsSink for ExtAudioFileSink {
    fn write(&mut self, samples: &[f32]) -> Result<(), SinkError> {
        if samples.is_empty() {
            return Ok(());
        }
        let mut list = AudioBufferList {
            mNumberBuffers: 1,
            mBuffers: [AudioBuffer {
                mNumberChannels: 1,
                mDataByteSize: (samples.len() * 4) as u32,
                mData: samples.as_ptr().cast_mut().cast::<c_void>(),
            }],
        };
        // SAFETY: the list points at `samples`, which ExtAudioFile only reads during the call.
        unsafe {
            check(
                ExtAudioFileWrite(self.file, samples.len() as u32, NonNull::from(&mut list)),
                "write",
            )
        }
    }

    fn close(self: Box<Self>) -> Result<(), SinkError> {
        let file = self.file;
        std::mem::forget(self);
        // SAFETY: `file` is open and disposed of once.
        unsafe { check(ExtAudioFileDispose(file), "close") }
    }
}

impl Drop for ExtAudioFileSink {
    fn drop(&mut self) {
        // SAFETY: a sink dropped without `close` still releases its file once.
        unsafe {
            ExtAudioFileDispose(self.file);
        }
    }
}
