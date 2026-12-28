package dev.simplevoicediary.phonecalls

import android.content.Context
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val ANSWERED = "answered"
private const val LOOK_EVERY_MS = 500L

/**
 * Says when a call is picked up, on the phone or in an app such as WhatsApp. The audio mode
 * tells a ringing call from an answered one and needs no permission. It is looked at rather
 * than listened to because Android reports its changes only from version 12, and here rather
 * than in JavaScript because timers there stop when the call's screen covers the app.
 */
class PhoneCallsModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private var last = AudioManager.MODE_NORMAL

  private fun mode(): Int =
    (appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager)?.mode
      ?: AudioManager.MODE_NORMAL

  private fun isCall(mode: Int): Boolean =
    mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION

  private val look = object : Runnable {
    override fun run() {
      val now = mode()
      // Only a call that begins counts: some apps leave their mode on long after a call, and
      // it comes back when another one has rung and was not answered.
      if (now != AudioManager.MODE_RINGTONE) {
        if (isCall(now) && now != last) sendEvent(ANSWERED)
        last = now
      }
      handler.postDelayed(this, LOOK_EVERY_MS)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("PhoneCalls")

    Events(ANSWERED)

    OnStartObserving(ANSWERED) {
      handler.post {
        handler.removeCallbacks(look)
        last = mode()
        handler.postDelayed(look, LOOK_EVERY_MS)
      }
    }

    OnStopObserving(ANSWERED) {
      handler.post { handler.removeCallbacks(look) }
    }

    OnDestroy {
      handler.post { handler.removeCallbacks(look) }
    }
  }
}
