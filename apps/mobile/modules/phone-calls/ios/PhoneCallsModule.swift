import AVFoundation
import ExpoModulesCore

// With the preference on, a call shown as a banner interrupts the audio session only when it is
// answered. A call shown full screen interrupts it as soon as it rings, whatever is asked for.
public class PhoneCallsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PhoneCalls")

    Function("ignoreRinging") { (ignore: Bool) in
      try AVAudioSession.sharedInstance().setPrefersNoInterruptionsFromSystemAlerts(ignore)
    }
  }
}
